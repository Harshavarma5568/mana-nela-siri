import { prisma } from "../config/prisma.js";
import { Router, type ErrorRequestHandler } from "express";
import { z } from "zod";

import {
  getActiveProductBySlug,
  listActiveProducts,
} from "../services/product.service.js";

const router = Router();

const slugSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const nonblank = z.string().regex(/\S/);
const productSchema = z.object({
  id: nonblank,
  name: nonblank,
  category: z.object({ id: nonblank, name: nonblank }),
  slug: slugSchema,
  description: z.string().nullable(), seoTitle: z.string().optional(), seoDescription: z.string().optional(),
  sortOrder: z.int(),
  images: z.array(z.object({
    id: nonblank,
    imageUrl: z.string(),
    altText: z.string().nullable(),
    sortOrder: z.int(),
  })),
  variants: z.array(z.object({
    id: nonblank,
    sku: nonblank,
    packLabel: nonblank,
    pricePaise: z.int().positive(),
    compareAtPricePaise: z.int().nonnegative().nullable(),
    stockQuantity: z.int().nonnegative(),
  })),
});

router.get("/", async (_req, res) => {
  const products = await listActiveProducts();

  res.status(200).json({
    success: true,
    data: z.array(productSchema).parse(products),
  });
});

router.get("/categories", async (_req, res) => {
  const categories = await prisma.category.findMany({
    where: { visible: true, archived: false },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { id: true, name: true, description: true, seoTitle: true, seoDescription: true },
  });

  res.status(200).json({
    success: true,
    data: categories,
  });
});
router.get("/:slug", async (req, res) => {
  const parsedSlug = slugSchema.safeParse(req.params.slug);

  if (!parsedSlug.success) {
    res.status(400).json({
      success: false,
      message: "Invalid product slug.",
    });
    return;
  }

  const product = await getActiveProductBySlug(parsedSlug.data);

  if (!product) {
    res.status(404).json({
      success: false,
      message: "Product not found.",
    });
    return;
  }

  res.status(200).json({
    success: true,
    data: productSchema.extend({ slug: z.literal(parsedSlug.data) }).parse(product),
  });
});

// Express rejects malformed percent escapes before the slug handler runs.
router.use(((error, _req, res, next) => {
  if (error instanceof URIError && "status" in error && error.status === 400) {
    res.status(400).json({ success: false, message: "Invalid product slug." });
    return;
  }
  next(error);
}) satisfies ErrorRequestHandler);

export default router;
