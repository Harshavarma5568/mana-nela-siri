import { Router } from "express";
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

router.get("/", async (_req, res) => {
  const products = await listActiveProducts();

  res.status(200).json({
    success: true,
    data: products,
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
    data: product,
  });
});

export default router;
