import {
  OrderStatus,
  Prisma,
  StockMovementType,
  StockReservationStatus,
} from "@prisma/client";

import { prisma } from "../config/prisma.js";

const RESERVATION_DURATION_MS = 5 * 60 * 1000;
const TRANSACTION_RETRIES = 3;

export class InventoryError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "InventoryError";
  }
}

export interface ReservationItem {
  productVariantId: string;
  quantity: number;
}

function validateItems(items: ReservationItem[]): ReservationItem[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new InventoryError("At least one item is required.", "EMPTY_CART");
  }

  const aggregated = new Map<string, number>();

  for (const item of items) {
    if (
      !item.productVariantId ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity <= 0
    ) {
      throw new InventoryError("Invalid inventory item.", "INVALID_ITEM");
    }

    const total =
      (aggregated.get(item.productVariantId) ?? 0) + item.quantity;

    if (!Number.isSafeInteger(total)) {
      throw new InventoryError("Invalid item quantity.", "INVALID_QUANTITY");
    }

    aggregated.set(item.productVariantId, total);
  }

  return [...aggregated.entries()]
    .map(([productVariantId, quantity]) => ({
      productVariantId,
      quantity,
    }))
    .sort((a, b) => a.productVariantId.localeCompare(b.productVariantId));
}

export async function serializableTransaction<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; attempt <= TRANSACTION_RETRIES; attempt++) {
    try {
      return await prisma.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 15000,
      });
    } catch (error) {
      const isSerializationConflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034";

      if (!isSerializationConflict || attempt === TRANSACTION_RETRIES) {
        throw error;
      }
    }
  }

  throw new InventoryError(
    "Inventory transaction could not be completed.",
    "TRANSACTION_RETRY_EXHAUSTED",
  );
}

/**
 * Reserves every requested variant or none of them.
 * The order must already exist and be PENDING_PAYMENT.
 */
export async function reserveOrderStock(
  orderId: string,
  requestedItems: ReservationItem[],
) {
  return serializableTransaction(tx => reserveStockInTransaction(tx, orderId, requestedItems));
}

export async function reserveStockInTransaction(
  tx: Prisma.TransactionClient,
  orderId: string,
  requestedItems: ReservationItem[],
) {
  if (!orderId?.trim()) {
    throw new InventoryError("Order ID is required.", "INVALID_ORDER_ID");
  }

  const items = validateItems(requestedItems);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + RESERVATION_DURATION_MS);

  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true },
  });

  if (!order) {
    throw new InventoryError("Order not found.", "ORDER_NOT_FOUND");
  }

  if (order.status !== OrderStatus.PENDING_PAYMENT) {
    throw new InventoryError(
      "Order is not awaiting payment.",
      "ORDER_NOT_PENDING",
    );
  }

  // Idempotency: an existing complete reservation is returned,
  // but a partial, expired or mismatched reservation is rejected.
  const existing = await tx.stockReservation.findMany({
    where: { orderId },
    orderBy: { productVariantId: "asc" },
  });

  if (existing.length > 0) {
    const matches =
      existing.length === items.length &&
      existing.every((reservation, index) => {
        const item = items[index];

        return (
          reservation.productVariantId === item.productVariantId &&
          reservation.quantity === item.quantity &&
          reservation.status === StockReservationStatus.ACTIVE &&
          reservation.expiresAt.getTime() > now.getTime()
        );
      });

    if (!matches) {
      throw new InventoryError(
        "Order already has a different or inactive reservation.",
        "RESERVATION_CONFLICT",
      );
    }

    return {
      orderId,
      expiresAt: existing[0].expiresAt,
      reservations: existing,
      alreadyReserved: true,
    };
  }

  const reservations = [];

  for (const item of items) {
    // Conditional decrement prevents concurrent overselling.
    const stockUpdate = await tx.productVariant.updateMany({
      where: {
        id: item.productVariantId,
        isActive: true,
        stockQuantity: { gte: item.quantity },
      },
      data: {
        stockQuantity: { decrement: item.quantity },
      },
    });

    if (stockUpdate.count !== 1) {
      throw new InventoryError(
        `Insufficient stock or inactive product variant: ${item.productVariantId}`,
        "INSUFFICIENT_STOCK",
      );
    }

    const reservation = await tx.stockReservation.create({
      data: {
        orderId,
        productVariantId: item.productVariantId,
        quantity: item.quantity,
        status: StockReservationStatus.ACTIVE,
        expiresAt,
      },
    });

    await tx.stockMovement.create({
      data: {
        productVariantId: item.productVariantId,
        movementType: StockMovementType.RESERVATION,
        quantityChange: -item.quantity,
        reason: "Stock reserved for pending checkout.",
        referenceId: reservation.id,
      },
    });

    reservations.push(reservation);
  }

  return {
    orderId,
    expiresAt,
    reservations,
    alreadyReserved: false,
  };

}

/**
 * Consumes active reservations after payment has been verified.
 * Stock is NOT decremented again: it was already deducted at reservation.
 */
export async function consumeOrderReservations(orderId: string) {
  return serializableTransaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { status: true },
    });

    if (!order) {
      throw new InventoryError("Order not found.", "ORDER_NOT_FOUND");
    }

    const reservations = await tx.stockReservation.findMany({
      where: { orderId },
      orderBy: { productVariantId: "asc" },
    });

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

    const now = new Date();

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
  });
}

/**
 * Releases expired reservations in a bounded batch.
 * Call this from a scheduled worker, not an uncoordinated in-process timer.
 */
export async function releaseExpiredReservations(limit = 100) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new InventoryError(
      "Batch limit must be between 1 and 500.",
      "INVALID_BATCH_LIMIT",
    );
  }

  return serializableTransaction(async (tx) => {
    const now = new Date();

    const expired = await tx.stockReservation.findMany({
      where: {
        status: StockReservationStatus.ACTIVE,
        expiresAt: { lte: now },
      },
      orderBy: { expiresAt: "asc" },
      take: limit,
    });

    let releasedCount = 0;

    for (const reservation of expired) {
      // Only the worker that changes ACTIVE -> EXPIRED restores stock.
      const updated = await tx.stockReservation.updateMany({
        where: {
          id: reservation.id,
          status: StockReservationStatus.ACTIVE,
          expiresAt: { lte: now },
        },
        data: {
          status: StockReservationStatus.EXPIRED,
          releasedAt: now,
        },
      });

      if (updated.count !== 1) {
        continue;
      }

      await tx.productVariant.update({
        where: { id: reservation.productVariantId },
        data: {
          stockQuantity: { increment: reservation.quantity },
        },
      });

      await tx.stockMovement.create({
        data: {
          productVariantId: reservation.productVariantId,
          movementType: StockMovementType.RESERVATION_RELEASE,
          quantityChange: reservation.quantity,
          reason: "Expired checkout reservation released.",
          referenceId: reservation.id,
        },
      });

      releasedCount++;
    }

    return { releasedCount };
  });
}