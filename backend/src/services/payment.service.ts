import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma.js";
import { razorpay } from "../config/razorpay.js";
import { inventoryTime } from "./inventory.service.js";
import { receipt, sessionMethod, sessionMethods, type Method, type SessionMode } from "./payment-session.js";

export class PaymentError extends Error {
  constructor(public readonly code: string) { super(code); }
}

const projection = {
  id: true, orderNumber: true, status: true, totalPaise: true, shippingFeePaise: true,
  subtotalPaise: true, taxPaise: true,
  items: { select: { productVariantId: true, quantity: true } },
  stockReservations: { select: { productVariantId: true, quantity: true, status: true, expiresAt: true } },
  paymentAllocation: { select: { paymentCaptureId: true } },
  payments: { select: {
    id: true, gatewayOrderId: true, amountPaise: true, currency: true,
    status: true, reconciliationStatus: true,
    captures: { select: {
      id: true, gatewayPaymentId: true, recordedAt: true, reconciliationStatus: true,
      amountPaise: true, currency: true,
      refunds: { select: { gatewayStatus: true, reconciliationStatus: true } },
    } },
  } },
} satisfies Prisma.OrderSelect;

async function snapshot(tx: Prisma.TransactionClient, orderId: string) {
  const order = await tx.order.findUnique({ where: { id: orderId }, select: projection });
  if (!order || order.payments.length > 1 || !order.stockReservations.length)
    throw new PaymentError("ORDER_UNAVAILABLE");
  const payment = order.payments[0];
  const holds = order.stockReservations;
  const expiresAt = holds[0].expiresAt;
  const now = await inventoryTime(tx);
  const complete = holds.length === order.items.length &&
    new Set(order.items.map(i => i.productVariantId)).size === holds.length &&
    order.items.every(i => i.quantity > 0 && holds.some(h => h.productVariantId === i.productVariantId &&
      h.quantity === i.quantity && h.expiresAt.getTime() === expiresAt.getTime()));
  if (!Number.isSafeInteger(order.totalPaise) || order.totalPaise <= 0 ||
      order.shippingFeePaise < 0 || order.subtotalPaise <= 0 || order.taxPaise < 0 ||
      order.totalPaise !== order.subtotalPaise + order.shippingFeePaise + order.taxPaise ||
      (payment && (payment.currency !== "INR" || payment.amountPaise !== order.totalPaise)))
    throw new PaymentError("ORDER_UNAVAILABLE");
  const payable = complete && order.status === "PENDING_PAYMENT" && !order.paymentAllocation &&
    holds.every(h => h.status === "ACTIVE") && expiresAt > now &&
    (!payment || (payment.status === "CREATED" && !payment.captures.length &&
      payment.reconciliationStatus === "NOT_REQUIRED"));
  return { order, payment, expiresAt, now, payable, complete };
}

export async function paymentStatus(orderId: string, gatewayOrderId: string) {
  const { order, payment, expiresAt, now, payable, complete } = await prisma.$transaction(
    tx => snapshot(tx, orderId), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  const method = payment && sessionMethod(payment.id);
  if (!method || payment.gatewayOrderId !== gatewayOrderId)
    throw new PaymentError("PAYMENT_NOT_FOUND");
  const capture = payment.captures[0];
  const confirmed = complete && ["CONFIRMED","PROCESSING","PACKED","SHIPPED","DELIVERED"].includes(order.status) &&
    order.stockReservations.every(h => h.status === "CONSUMED") &&
    payment.status === "CAPTURED" && payment.reconciliationStatus === "RESOLVED" &&
    payment.captures.length === 1 && capture.id === order.paymentAllocation?.paymentCaptureId &&
    capture.amountPaise === order.totalPaise && capture.currency === "INR" &&
    capture.reconciliationStatus === "ALLOCATED_TO_ORDER" &&
    capture.refunds.every(r => r.gatewayStatus === "FAILED" && r.reconciliationStatus !== "MANUAL_REVIEW");
  const expired = !capture && !order.paymentAllocation && order.status === "PENDING_PAYMENT" &&
    payment.status === "CREATED" && payment.reconciliationStatus === "NOT_REQUIRED" && expiresAt <= now;
  return {
    orderId, orderNumber: order.orderNumber, amountPaise: order.totalPaise, currency: "INR",
    reference: payment.id, method, gatewayOrderId, expiresAt, reservationExpiresAt: expiresAt,
    ...(method === "checkout" && { allowedMethods: sessionMethods(payment.id)! }),
    serverTime: now, orderStatus: confirmed ? "CONFIRMED" : expired ? "EXPIRED" : order.status,
    paymentStatus: confirmed ? "CAPTURED" : expired ? "EXPIRED" : "PENDING",
    reconciliationStatus: confirmed || payable || expired ? "CLEAR" : "REQUIRED",
    ...(confirmed && { gatewayPaymentId: capture.gatewayPaymentId, capturedAt: capture.recordedAt }),
  };
}

export async function createRazorpayOrder(orderId: string, method: SessionMode, key: string, allowed: readonly Method[] = []) {
  if (!razorpay) throw new PaymentError("UNAVAILABLE");
  const id = receipt(orderId, method, key, allowed);
  // Read committed ensures a waiter sees the winning insert after the order lock.
  // No remote call is made while holding database locks.
  const attempt = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
    const { order, payment, payable, expiresAt, now } = await snapshot(tx, orderId);
    if (!payable) throw new PaymentError("ORDER_NOT_PAYABLE");
    if (payment && payment.id !== id) throw new PaymentError("SESSION_CONFLICT");
    const deadline = Date.now() + expiresAt.getTime() - now.getTime();
    if (!payment) {
      await tx.payment.create({
        data: { id, orderId, amountPaise: order.totalPaise, currency: "INR", status: "CREATED" },
      });
    }
    return { amount: order.totalPaise, fresh: !payment, mapped: payment?.gatewayOrderId,
      deadline };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });

  let gatewayOrderId = attempt.mapped;
  if (!gatewayOrderId) {
    if (Date.now() >= attempt.deadline) throw new PaymentError("ORDER_NOT_PAYABLE");
    // Only the creator can POST. Even a crash before the request requires
    // positive receipt recovery or operator review, never another blind POST.
    const gateway = attempt.fresh
      ? await razorpay.orders.create({ amount: attempt.amount, currency: "INR", receipt: id, partial_payment: false })
      : await razorpay.orders.all({ receipt: id, count: 2 }).then(page => {
          if (page.items.length !== 1) throw new PaymentError("RECOVERY_PENDING");
          return page.items[0];
        });
    if (!gateway || typeof gateway.id !== "string" || !/^order_[A-Za-z0-9]{1,120}$/.test(gateway.id) ||
        gateway.receipt !== id || gateway.currency !== "INR" || gateway.amount !== attempt.amount)
      throw new PaymentError("RECOVERY_PENDING");
    gatewayOrderId = gateway.id;
    const paid = gateway.status !== "created" || gateway.amount_paid !== 0;
    await prisma.payment.updateMany({
      where: { id, orderId, gatewayOrderId: null, amountPaise: attempt.amount, currency: "INR" },
      data: { gatewayOrderId, ...(paid && {
        reconciliationStatus: "PENDING_REVIEW",
        reconciliationReason: "Gateway order is not pristine. Verify payment activity before proceeding.",
      }) },
    });
    if (paid)
      throw new PaymentError("RECONCILIATION_REQUIRED");
  }
  const session = await paymentStatus(orderId, gatewayOrderId);
  if (session.paymentStatus !== "PENDING" || session.reconciliationStatus !== "CLEAR")
    throw new PaymentError("ORDER_NOT_PAYABLE");
  return session;
}
