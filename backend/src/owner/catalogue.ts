import {expiry} from "./uploads.js";
import { Prisma, type ProductVariant } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { serializableTransaction } from "../services/inventory.service.js";

type Tx = Prisma.TransactionClient;
const id = z.string().regex(/^[\w-]{1,100}$/);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[\x20-\x7e\x80-\uffff]*$/).regex(/^[^<>]*$/);
const base = {
  name: text(120).min(1),
  slug: z
    .string()
    .max(160)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
};
const image = z.strictObject({
  id,
  imageUrl: z.string().max(512).regex(/^(?:\/optimized\/[\w-]{1,160}|(?:\/product-uploads|https:\/\/[a-zA-Z0-9.-]+\/products)\/[a-f0-9-]{36})\.webp$/),
  altText: text(240).nullable(),
  sortOrder: z.int().nonnegative(),
});
const content = z.strictObject({
  ...base,
  categoryId: id,
  seoTitle: text(100),
  seoDescription: text(320),
  description: z
    .string()
    .trim()
    .max(5000)
    .regex(/^[\t\r\n\x20-\uffff]*$/).regex(/^[^<>]*$/),
  // The first image is primary, matching the public catalogue.
  images: z
    .array(image)
    .max(12)
    .refine(
      (list) =>
        list.every((i, n) => i.sortOrder === n) && new Set(list.map((i) => i.id)).size === list.length,
    ),
});
const positive = z.int().positive().max(2_000_000_000);
const dimension = positive.max(10000).optional();
const fields = z.strictObject({
  sku: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][\w.-]{0,79}$/)
    .toUpperCase(),
  packLabel: text(64).min(1),
  capacityMl: positive,
  pricePaise: positive,
  active: z.boolean(),
  threshold: z.int().min(0).max(2_000_000_000),
  packedWeightGrams: positive.max(1000000),
  unitLengthMm: dimension,
  unitWidthMm: dimension,
  unitHeightMm: dimension,
});
const command = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("product"), id: id.optional(), value: content }),
  z.strictObject({ kind: z.literal("variant"), id: id.optional(), productId: id, value: fields }),
  z.strictObject({
    kind: z.literal("category"),
    id: id.optional(),
    value: z.strictObject({ ...base, visible: z.boolean(), description: content.shape.description.optional(), seoTitle: text(100).optional(), seoDescription: text(320).optional() }),
  }),
  z.strictObject({ kind: z.literal("archiveCategory"), id }),
  z.strictObject({ kind: z.literal("restoreCategory"), id }),
  z.strictObject({ kind: z.literal("move"), id, direction: z.literal([-1, 1]) }),
  z.strictObject({
    kind: z.literal("status"),
    id,
    action: z.enum(["Publish", "Republish", "Unpublish", "Archive", "Restore"]),
  }),
  z.strictObject({
    kind: z.literal("adjust"),
    variantId: id,
    key: id,
    operation: z.enum(["Add", "Reduce", "Correct"]),
    units: z.int().min(0).max(2_000_000_000),
    reason: text(300).min(1),
  }),
]);
const change = z.strictObject({ revision: z.int().min(0).max(2147483646), command });
type Command = z.infer<typeof command>;
class Rejected extends Error {
  constructor(readonly status = 409, readonly reason?: string) {
    super();
  }
}
function ensure(ok: unknown, status = 409): asserts ok {
  if (!ok) throw new Rejected(status);
}

const categories = (tx: Tx) =>
  tx.category.findMany({
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
  });
async function editCategory(
  tx: Tx,
  c: Extract<Command, { kind: "category" | "move" | "archiveCategory" | "restoreCategory" }>,
) {
  const all = await categories(tx);
  const list = all.filter(row => !row.archived);
  const append = (list.at(-1)?.sortOrder ?? -1) + 1;
  if (c.kind === "restoreCategory") {
    const row = all.find(item => item.id === c.id);
    ensure(row, 404);
    ensure(row.archived || !row.visible);
    // Archived positions can be reused. Hidden categories keep their existing position.
    await tx.category.update({
      where: { id: row.id },
      data: { archived: false, visible: true, ...(row.archived ? { sortOrder: append } : {}) },
    });
    return row.id;
  }
  if (c.kind === "category") {
    // Both unique indexes include archived records. Check under the catalogue lock.
    const others = all.filter(row => row.id !== c.id);
    const match = others.find(row => row.name.trim().toLowerCase() === c.value.name.toLowerCase());
    if (match) throw new Rejected(409,
      match.archived || !match.visible ? "CATEGORY_DISABLED" : "CATEGORY_NAME_TAKEN");
    if (others.some(row => row.slug === c.value.slug))
      throw new Rejected(409, "CATEGORY_SLUG_TAKEN");
  }
  if (c.kind === "category" && !c.id) {
    return (
      await tx.category.create({ data: { ...c.value, sortOrder: append } })
    ).id;
  }
  const index = list.findIndex((row) => row.id === c.id);
  const row = list[index];
  ensure(row, 404);
  if (c.kind === "category" && c.value.slug !== row.slug) throw new Rejected(409, "CATEGORY_URL_FIXED");
  if (c.kind === "move") {
    const adjacent = list[index + c.direction];
    ensure(adjacent, 400);
    const target = adjacent.sortOrder;
    await tx.category.update({ where: { id: adjacent.id }, data: { sortOrder: row.sortOrder } });
    await tx.category.update({ where: { id: row.id }, data: { sortOrder: target } });
  } else {
    if (c.kind === "archiveCategory" && await tx.product.count({
      where: { categoryId: row.id, status: { not: "Archived" } },
    })) throw new Rejected(409, "CATEGORY_IN_USE");
    await tx.category.update({
      where: { id: row.id },
      data: c.kind === "category" ? c.value : { visible: false, archived: true },
    });
  }
  return row.id;
}

async function editProduct(tx: Tx, c: Extract<Command, { kind: "product" | "variant" | "status" }>) {
  const productId = c.kind === "variant" ? c.productId : c.id;
  const current = productId && (await tx.product.findUnique({ where: { id: productId }, include: { images: true } }));
  if (productId) {
    ensure(current);
    const restoring = c.kind === "status" && c.action === "Restore";
    ensure((current.status === "Archived") === restoring);
    if (restoring && !await tx.category.findFirst({
      where: { id: current.categoryId, archived: false },
    })) throw new Rejected(409, "RESTORE_CATEGORY_FIRST");
  }
  const version = { catalogueVersion: { increment: 1 } };
  let entityId: string;
  let parent: string;
  if (c.kind === "product") {
    const { images, ...data } = c.value;
    ensure(await tx.category.findFirst({ where: { id: data.categoryId, archived: false } }), 400);
    for (const { imageUrl: url } of images) {
      if (url.startsWith("/optimized/")) continue;
      const attached = await tx.imageUpload.updateMany({
        where: { url, ready: true },
        data: { expires: null },
      });
      ensure(attached.count === 1, 400);
    }
    const create = images;
    const product = c.id
      ? await tx.product.update({
          where: { id: c.id },
          data: { ...version, ...data, images: { deleteMany: {}, create } },
        })
      : await tx.product.create({
          data: { ...data, status: "Draft", isActive: false, images: { create } },
        });
    if (current) {
      for (const { imageUrl: url } of current.images) {
        if (url.startsWith("/optimized/") || images.some(image => image.imageUrl === url)) continue;
        if (!await tx.productImage.count({ where: { imageUrl: url } })) {
          await tx.imageUpload.updateMany({ where: { url }, data: { expires: expiry() } });
        }
      }
    }
    parent = entityId = product.id;
  } else if (c.kind === "variant") {
    const { active, packedWeightGrams, ...rest } = c.value;
    const data = { ...rest, isActive: active, unitShippingWeightGrams: packedWeightGrams };
    parent = c.productId;
    await tx.product.update({ where: { id: parent }, data: version });
    entityId = (
      c.id
        ? await tx.productVariant.update({ where: { id: c.id, productId: parent }, data })
        : await tx.productVariant.create({ data: { ...data, productId: parent } })
    ).id;
  } else {
    ensure(current);
    const transitions = {
      Publish: { from: "Draft", to: "Published" },
      Unpublish: { from: "Published", to: "Unpublished" },
      Republish: { from: "Unpublished", to: "Published" },
      Archive: { from: current.status, to: "Archived" },
      Restore: { from: "Archived", to: "Draft" },
    };
    const { from, to: status } = transitions[c.action];
    ensure(current.status === from);
    parent = entityId = c.id;
    await tx.product.update({
      where: { id: parent },
      data: { ...version, status, isActive: status === "Published" },
    });
  }
  // Revalidate the resulting aggregate, including edits to live products.
  const live = await tx.product.findFirst({
    where: { id: parent, isActive: true },
    include: {
      category: true,
      images: { orderBy: { sortOrder: "asc" } },
      variants: { where: { isActive: true } },
    },
  });
  if (live) {
    // Existing published items remain editable while their category hides them.
    const sameCategory = c.kind !== "status" && current && current.categoryId === live.categoryId;
    ensure(
      content.safeParse({
        name: live.name,
        slug: live.slug,
        description: live.description,
        categoryId: live.categoryId,
        seoTitle: live.seoTitle,
        seoDescription: live.seoDescription,
        images: live.images.map(({ id, imageUrl, altText, sortOrder }) => ({
          id,
          imageUrl,
          altText,
          sortOrder,
        })),
      }).success &&
        (live.category.visible || sameCategory) &&
        !live.category.archived &&
        live.description?.trim() &&
        live.images.length &&
        live.images.every((i) => i.altText?.trim()) &&
        live.variants.length &&
        live.variants.every(
          (v) =>
            fields.safeParse(toFields(v)).success && v.unitLengthMm && v.unitHeightMm && v.unitWidthMm,
        ),
      400,
    );
  }
  return entityId;
}

function toFields(v: ProductVariant) {
  return {
    sku: v.sku,
    packLabel: v.packLabel,
    pricePaise: v.pricePaise,
    capacityMl: v.capacityMl,
    threshold: v.threshold,
    active: v.isActive,
    packedWeightGrams: v.unitShippingWeightGrams,
    unitLengthMm: v.unitLengthMm,
    unitWidthMm: v.unitWidthMm,
    unitHeightMm: v.unitHeightMm,
  };
}

export async function stockRows(tx: Tx, variants: ProductVariant[]) {
  const sums = await tx.stockReservation.groupBy({
    by: ["productVariantId"],
    where: { productVariantId: { in: variants.map((v) => v.id) }, status: "ACTIVE" },
    _sum: { quantity: true },
  });
  const totals = new Map(sums.map((s) => [s.productVariantId, s._sum.quantity ?? 0]));
  return variants.map((v) => {
    const reserved = totals.get(v.id) ?? 0;
    return {
      ...toFields(v),
      id: v.id,
      productId: v.productId,
      available: v.stockQuantity,
      reserved,
      physical: v.stockQuantity + reserved,
    };
  });
}

type Adjustment = Extract<Command, { kind: "adjust" }>;
type Movement = Adjustment & {
  actor: string;
  sku: string;
  at: number;
  before: number;
  after: number;
  reserved: number;
};

async function adjust(tx: Tx, c: Adjustment, actor: string, revision: number) {
  ensure(c.operation === "Correct" || c.units > 0, 400);
  await tx.$queryRaw`SELECT "id" FROM "ProductVariant" WHERE "id" = ${c.variantId} FOR UPDATE`;
  const v = await tx.productVariant.findUnique({
    where: { id: c.variantId },
    include: { product: true },
  });
  ensure(v && v.product.status !== "Archived");
  const [{ physical: before, reserved }] = await stockRows(tx, [v]);
  const after =
    c.operation === "Correct" ? c.units : before + (c.operation === "Add" ? c.units : -c.units);
  ensure(after >= reserved && after <= 2147483647 && after !== before);
  const delta = after - before;
  const changed = await tx.productVariant.updateMany({
    where: { id: v.id, stockQuantity: v.stockQuantity },
    data: { stockQuantity: { increment: delta } },
  });
  ensure(changed.count === 1);
  const adjustment: Movement = { ...c, actor, sku: v.sku, at: Date.now(), before, after, reserved };
  const movement = await tx.stockMovement.create({
    data: {
      productVariantId: v.id,
      movementType: "ADJUSTMENT",
      quantityChange: delta,
      reason: c.reason,
      adjustmentKey: c.key,
      adjustment,
      revision,
    },
  });
  return movement.id;
}

const singleton = { id: 1 };
async function apply(tx: Tx, input: z.infer<typeof change>, actor: string) {
  const { command: c, revision } = input;
  await tx.$queryRaw`SELECT "id" FROM "CatalogueRevision" WHERE "id" = 1 FOR UPDATE`;
  const current = await tx.catalogueRevision.findUniqueOrThrow({ where: singleton });
  if (c.kind === "adjust") {
    const previous = await tx.stockMovement.findUnique({ where: { adjustmentKey: c.key } });
    if (previous) {
      const m = previous.adjustment as Movement;
      ensure(
        previous.revision === revision + 1 &&
          current.revision === previous.revision &&
          m.actor === actor &&
          m.variantId === c.variantId &&
          m.operation === c.operation &&
          m.units === c.units &&
          m.reason === c.reason,
      );
      return;
    }
  }
  ensure(current.revision === revision);
  let entityId: string;
  if (c.kind === "adjust") entityId = await adjust(tx, c, actor, revision + 1);
  else if (c.kind === "category" || c.kind === "move" || c.kind === "archiveCategory" || c.kind === "restoreCategory")
    entityId = await editCategory(tx, c);
  else entityId = await editProduct(tx, c);
  await tx.catalogueRevision.update({ where: singleton, data: { revision: { increment: 1 } } });
  const action = c.kind === "status" ? c.action : c.kind;
  await tx.auditLog.create({
    data: {
      adminId: actor,
      entityId,
      action: "CATALOGUE_" + action.toUpperCase(),
      entityType:
        c.kind === "adjust"
          ? "StockMovement"
          : c.kind === "variant"
            ? "ProductVariant"
            : c.kind === "product" || c.kind === "status"
              ? "Product"
              : "Category",
      metadata: { revision: revision + 1 },
    },
  });
}

const include = {
  images: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { id: true, imageUrl: true, altText: true, sortOrder: true },
  },
  variants: { orderBy: { id: "asc" } },
} satisfies Prisma.ProductInclude;

async function snapshot(tx: Tx) {
  const { revision } = await tx.catalogueRevision.findUniqueOrThrow({ where: singleton });
  const list = await tx.product.findMany({ include, orderBy: [{ createdAt: "desc" }, { id: "asc" }] });
  const rows = await stockRows(
    tx,
    list.flatMap((p) => p.variants),
  );
  const balances = new Map(rows.map((r) => [r.id, r.physical]));
  const history = await tx.stockMovement.findMany({
    where: { revision: { not: null } },
    orderBy: { revision: "desc" },
    take: 100,
  });
  // The adapter accepts only contiguous adjustment chains. A sale breaks
  // that chain. Keep the full ledger accessible via /inventory/movements.
  const movements = [];
  for (const entry of history) {
    const m = entry.adjustment as Movement;
    if (balances.get(m.variantId) !== m.after) {
      balances.delete(m.variantId);
      continue;
    }
    balances.set(m.variantId, m.before);
    movements.push({ ...m, id: entry.id });
  }
  const products = list.map(
    ({
      id,
      name,
      slug,
      description,
      categoryId,
      seoTitle,
      seoDescription,
      images,
      status,
      variants,
    }) => ({
      id,
      name,
      slug,
      description: description ?? "",
      categoryId,
      seoTitle,
      seoDescription,
      images,
      status,
      variantIds: variants.map((v) => v.id),
    }),
  );
  const all = await categories(tx);
  return {
    revision,
    products,
    suggestedCapacitiesMl: [1000, 2000, 5000],
    categories: all.filter(row => !row.archived),
    archivedCategories: all.filter(row => row.archived),
    inventory: { rows, movements },
  };
}

const paging = {
  page: z
    .string()
    .regex(/^[1-9]\d{0,3}$/)
    .transform(Number)
    .default(1),
  limit: z
    .string()
    .regex(/^(?:[1-9]\d?|100)$/)
    .transform(Number)
    .default(25),
};
const search = z.strictObject({
  ...paging,
  q: text(80).min(1).optional(),
  categoryId: id.optional(),
  status: z.enum(["Draft", "Published", "Unpublished", "Archived"]).optional(),
});

export const catalogue = Router();
catalogue.get("/catalogue", async (req, res) => {
  z.strictObject({}).parse(req.query);
  res.json({ status: 200, data: await serializableTransaction(snapshot) });
});
catalogue.post("/catalogue", async (req, res) => {
  z.strictObject({}).parse(req.query);
  const input = change.parse(req.body);
  const data = await serializableTransaction(async (tx) => {
    await apply(tx, input, res.locals.owner.ownerId);
    return snapshot(tx);
  });
  res.json({ status: 200, data });
});
catalogue.get("/products/:id", async (req, res) => {
  z.strictObject({}).parse(req.query);
  const where = { id: id.parse(req.params.id) };
  const product = await serializableTransaction((tx) => tx.product.findUnique({ where, include }));
  ensure(product, 404);
  res.json({ data: product });
});
catalogue.get(["/products", "/inventory"], async (req, res) => {
  const { page, limit, q, categoryId, status } = search.parse(req.query);
  const contains = { contains: q?.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
  const where: Prisma.ProductWhereInput = {
    categoryId,
    status,
    ...(q && {
      OR: [{ name: contains }, { category: { name: contains } }, { slug: contains }, { variants: { some: { sku: contains } } }],
    }),
  };
  const bounds = { skip: (page - 1) * limit, take: limit };
  const result = await serializableTransaction(async (tx) => {
    if (req.path.toLowerCase().startsWith("/inventory")) {
      const variants = await tx.productVariant.findMany({
        ...bounds,
        where: { product: where },
        orderBy: { id: "asc" },
      });
      return {
        total: await tx.productVariant.count({ where: { product: where } }),
        data: await stockRows(tx, variants),
      };
    }
    return {
      total: await tx.product.count({ where }),
      data: await tx.product.findMany({
        ...bounds,
        where,
        include,
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      }),
    };
  });
  res.json({ page, limit, ...result });
});
catalogue.get("/inventory/movements", async (req, res) => {
  const { page, limit, variantId } = z
    .strictObject({ ...paging, variantId: id.optional() })
    .parse(req.query);
  const data = await serializableTransaction((tx) =>
    tx.stockMovement.findMany({
      where: { productVariantId: variantId, revision: { not: null } },
      orderBy: { revision: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      select: { id: true, adjustment: true, revision: true },
    }),
  );
  res.json({ page, limit, data });
});
catalogue.use(((error, req, res, next) => {
  const status =
    error instanceof Rejected
      ? error.status
      : error instanceof z.ZodError
        ? 400
        : ["P2002", "P2025", "P2034"].includes(error?.code)
          ? 409
          : undefined;
  if (!status) return next(error);
  let reason = error instanceof Rejected ? error.reason : undefined;
  if (error?.code === "P2002" && req.body?.command?.kind === "category") {
    const target = String(error.meta?.target ?? "");
    reason = /slug/i.test(target) ? "CATEGORY_SLUG_TAKEN"
      : /name/i.test(target) ? "CATEGORY_NAME_TAKEN" : "CATEGORY_DUPLICATE";
  }
  res
    .status(status)
    .json({
      status,
      error: reason ?? (status === 409 ? "CONFLICT" : status === 404 ? "NOT_FOUND" : "INVALID_INPUT"),
    });
}) satisfies import("express").ErrorRequestHandler);
