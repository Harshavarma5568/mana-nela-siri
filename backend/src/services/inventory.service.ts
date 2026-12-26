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

export function isTransactionConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  // Raw order locks can surface the PostgreSQL serialization/deadlock SQLSTATE.
  return error.code === "P2034" || (error.code === "P2010" &&
    (error.meta?.code === "40001" || error.meta?.code === "40P01"));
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
      if (!isTransactionConflict(error) || attempt === TRANSACTION_RETRIES) {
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
  return serializableTransaction(async tx => {
    // Checkout already owns its newly inserted order.
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
    return reserveStockInTransaction(tx, orderId, requestedItems);
  });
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
  const now = await inventoryTime(tx);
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
        product: { isActive: true },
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

// Only the allocator can initiate consumption. Legacy callers can acknowledge a replay.
export async function consumeOrderReservations(orderId: string) {
  return serializableTransaction(async tx => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { paymentAllocation: { select: { id: true } }, stockReservations: { select: { status: true } } },
    });
    if (!order?.paymentAllocation || !order.stockReservations.length ||
        order.stockReservations.some(r => r.status !== StockReservationStatus.CONSUMED)) {
      throw new InventoryError("Verified allocation required.", "RESERVATION_NOT_AVAILABLE");
    }
    return { orderId, alreadyConsumed: true };
  });
}

// Transaction start time can predate a lock wait.
export async function inventoryTime(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp()::timestamptz(3) AS "now"`;
  return row.now;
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
    const now = await inventoryTime(tx);

    // Claim parent orders first, like capture, allocation and refund. Locks
    // disappear on rollback, so a restarted worker needs no lease recovery.
    const expired = await tx.$queryRaw<Array<{
      id: string; orderId: string; productVariantId: string; quantity: number;
    }>>`
      SELECT r."id", r."orderId", r."productVariantId", r."quantity"
      FROM "StockReservation" r JOIN "Order" o ON o."id" = r."orderId"
      WHERE r."status" = 'ACTIVE' AND r."expiresAt" <= ${now}
        AND o."status" IN ('PENDING_PAYMENT', 'PAYMENT_REVIEW', 'CANCELLED', 'PAYMENT_FAILED', 'REFUNDED')
        AND NOT EXISTS (
          SELECT 1 FROM "OrderPaymentAllocation" a WHERE a."orderId" = o."id"
        )
      ORDER BY r."expiresAt", r."orderId", r."id"
      LIMIT ${limit}
      FOR UPDATE OF o SKIP LOCKED
    `;

    const affected = new Set<string>();
    let releasedCount = 0;

    expired.sort((a, b) => a.productVariantId.localeCompare(b.productVariantId));
    for (const reservation of expired) {
      if (reservation.quantity <= 0) {
        throw new InventoryError("Invalid reservation quantity.", "INVALID_ITEM");
      }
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

      affected.add(reservation.orderId);
      releasedCount++;
    }

    // A recorded capture may be waiting for an interrupted allocation.
    if (affected.size) {
      await tx.order.updateMany({
        where: {
          id: { in: [...affected] },
          status: OrderStatus.PENDING_PAYMENT,
          payments: { some: { captures: { some: { reconciliationStatus: "PENDING_REVIEW" } } } },
        },
        data: { status: OrderStatus.PAYMENT_REVIEW },
      });
    }
    return { releasedCount };
  });
}
