import {
  OrderStatus,
  PaymentStatus,
  Prisma,
  StockReservationStatus,
} from "@prisma/client";

import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { razorpay, razorpayConfigured } from "../config/razorpay.js";

export class PaymentError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = "PaymentError";
  }
}

async function preparePaymentAttempt(orderId: string) {
  return prisma.$transaction(
    async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { stockReservations: true },
      });

      if (!order) {
        throw new PaymentError("Order not found.", "ORDER_NOT_FOUND");
      }

      if (order.status !== OrderStatus.PENDING_PAYMENT) {
        throw new PaymentError(
          "This order is not awaiting payment.",
          "ORDER_NOT_PAYABLE",
        );
      }

      const now = new Date();

      if (
        order.stockReservations.length === 0 ||
        order.stockReservations.some(
          (reservation) =>
            reservation.status !== StockReservationStatus.ACTIVE ||
            reservation.expiresAt <= now,
        )
      ) {
        throw new PaymentError(
          "Stock reservation expired or is unavailable.",
          "RESERVATION_NOT_AVAILABLE",
        );
      }

      const existing = await tx.payment.findFirst({
        where: { orderId },
        orderBy: { createdAt: "desc" },
      });

      if (existing?.status === PaymentStatus.CREATED) {
        return { payment: existing, isNew: false };
      }

      if (
        existing &&
        existing.status !== PaymentStatus.FAILED
      ) {
        throw new PaymentError(
          "The latest payment attempt must be resolved before retrying.",
          "PAYMENT_ATTEMPT_NOT_RETRYABLE",
        );
      }

      if (
        !Number.isSafeInteger(order.totalPaise) ||
        order.totalPaise <= 0
      ) {
        throw new PaymentError(
          "Order amount is invalid.",
          "INVALID_ORDER_AMOUNT",
        );
      }

      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          amountPaise: order.totalPaise,
          currency: "INR",
          status: PaymentStatus.CREATED,
        },
      });

      return { payment, isNew: true };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    },
  );
}

export async function createRazorpayOrder(orderId: string) {
  if (!orderId?.trim()) {
    throw new PaymentError("Order ID is required.", "INVALID_ORDER_ID");
  }

  if (!razorpayConfigured || !razorpay) {
    throw new PaymentError(
      "Razorpay is not configured.",
      "RAZORPAY_NOT_CONFIGURED",
    );
  }

  const { payment, isNew } = await preparePaymentAttempt(orderId);

  if (payment.gatewayOrderId) {
    return {
      paymentId: payment.id,
      razorpayOrderId: payment.gatewayOrderId,
      amountPaise: payment.amountPaise,
      currency: payment.currency,
      keyId: env.RAZORPAY_KEY_ID!,
    };
  }

  if (!isNew) {
    const recovered = await razorpay.orders.all({
      receipt: payment.id,
    });

    const matches = recovered.items.filter(
      (item) => item.receipt === payment.id,
    );

    if (matches.length !== 1) {
      throw new PaymentError(
        "Gateway order recovery is pending. No new order was created.",
        "PAYMENT_ORDER_RECOVERY_REQUIRED",
      );
    }

    const gatewayOrder = matches[0];

    if (
      gatewayOrder.amount !== payment.amountPaise ||
      gatewayOrder.currency !== payment.currency
    ) {
      throw new PaymentError(
        "Recovered gateway order does not match the payment record.",
        "GATEWAY_ORDER_MISMATCH",
      );
    }

    const saved = await prisma.payment.updateMany({
      where: { id: payment.id, gatewayOrderId: null },
      data: { gatewayOrderId: gatewayOrder.id },
    });

    const current = await prisma.payment.findUnique({
      where: { id: payment.id },
    });

    if (
      saved.count !== 1 &&
      current?.gatewayOrderId !== gatewayOrder.id
    ) {
      throw new PaymentError(
        "Could not safely recover the gateway order.",
        "GATEWAY_ORDER_SAVE_CONFLICT",
      );
    }

    return {
      paymentId: payment.id,
      razorpayOrderId: gatewayOrder.id,
      amountPaise: payment.amountPaise,
      currency: payment.currency,
      keyId: env.RAZORPAY_KEY_ID!,
    };
  }

  const gatewayOrder = await razorpay.orders.create({
    amount: payment.amountPaise,
    currency: payment.currency,
    receipt: payment.id,
    partial_payment: false,
    notes: {
      internal_payment_id: payment.id,
      internal_order_id: payment.orderId,
    },
  });

  if (
    gatewayOrder.amount !== payment.amountPaise ||
    gatewayOrder.currency !== payment.currency ||
    gatewayOrder.receipt !== payment.id
  ) {
    throw new PaymentError(
      "Razorpay returned an unexpected order.",
      "GATEWAY_ORDER_MISMATCH",
    );
  }

  const saved = await prisma.payment.updateMany({
    where: { id: payment.id, gatewayOrderId: null },
    data: { gatewayOrderId: gatewayOrder.id },
  });

  const current = await prisma.payment.findUnique({
    where: { id: payment.id },
  });

  if (
    saved.count !== 1 &&
    current?.gatewayOrderId !== gatewayOrder.id
  ) {
    throw new PaymentError(
      "Could not save the Razorpay order ID.",
      "GATEWAY_ORDER_SAVE_CONFLICT",
    );
  }

  return {
    paymentId: payment.id,
    razorpayOrderId: gatewayOrder.id,
    amountPaise: payment.amountPaise,
    currency: payment.currency,
    keyId: env.RAZORPAY_KEY_ID!,
  };
}