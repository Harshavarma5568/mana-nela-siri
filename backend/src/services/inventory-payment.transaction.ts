import {
  OrderStatus,
  Prisma,
  StockReservationStatus,
} from "@prisma/client";

import { InventoryError, inventoryTime } from "./inventory.service.js";

/**
 * Consumes active reservations using a transaction owned by the caller.
 * The caller must coordinate this with verified payment status changes.
 *
 * Do not call this function outside a database transaction.
 */
export async function consumeOrderReservationsInTransaction(
  tx: Prisma.TransactionClient,
  orderId: string,
) {
  if (!orderId?.trim()) {
    throw new InventoryError("Order ID is required.", "INVALID_ORDER_ID");
  }

  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: {
      status: true,
      paymentAllocation: { select: { id: true } },
      items: { select: { productVariantId: true, quantity: true } },
    },
  });

  if (!order) {
    throw new InventoryError("Order not found.", "ORDER_NOT_FOUND");
  }

  const reservations = await tx.stockReservation.findMany({
    where: { orderId },
    orderBy: { productVariantId: "asc" },
  });

  // The unique allocation must exist in this transaction before confirmation.
  const quantities = new Map(reservations.map(r => [r.productVariantId, r.quantity]));
  if (!order.paymentAllocation || quantities.size !== order.items.length ||
      new Set(order.items.map(i => i.productVariantId)).size !== order.items.length ||
      order.items.some(i => !i.productVariantId || i.quantity <= 0 ||
        quantities.get(i.productVariantId) !== i.quantity)) {
    throw new InventoryError("Incomplete allocated inventory.", "RESERVATION_NOT_AVAILABLE");
  }

  if (
    order.status === OrderStatus.CONFIRMED &&
    reservations.length > 0 &&
    reservations.every(
      (item) => item.status === StockReservationStatus.CONSUMED,
    )
  ) {
    return { orderId, alreadyConsumed: true };
  }

  if (
    order.status !== OrderStatus.PENDING_PAYMENT ||
    reservations.length === 0
  ) {
    throw new InventoryError(
      "Order has no consumable pending reservations.",
      "RESERVATION_NOT_AVAILABLE",
    );
  }

  const now = await inventoryTime(tx);

  for (const reservation of reservations) {
    const updated = await tx.stockReservation.updateMany({
      where: {
        id: reservation.id,
        status: StockReservationStatus.ACTIVE,
        expiresAt: { gt: now },
      },
      data: {
        status: StockReservationStatus.CONSUMED,
        consumedAt: now,
      },
    });

    if (updated.count !== 1) {
      throw new InventoryError(
        "Reservation expired or was already released.",
        "RESERVATION_EXPIRED",
      );
    }
  }

  const orderUpdate = await tx.order.updateMany({
    where: {
      id: orderId,
      status: OrderStatus.PENDING_PAYMENT,
    },
    data: {
      status: OrderStatus.CONFIRMED,
    },
  });

  if (orderUpdate.count !== 1) {
    throw new InventoryError(
      "Order status changed during payment processing.",
      "ORDER_STATUS_CONFLICT",
    );
  }

  return { orderId, alreadyConsumed: false };
}
