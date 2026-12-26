import { Router } from "express";
import { z } from "zod";

import { checkPincodeServiceability, quoteShipping } from "../services/shipping.service.js";

const router = Router();

const pincodeSchema = z.string().regex(/^[1-9][0-9]{5}$/);

router.get("/check/:pincode", async (req, res) => {
  const parsed = pincodeSchema.safeParse(req.params.pincode);

  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: "Enter a valid six-digit Indian pincode.",
    });
    return;
  }

  const result = await checkPincodeServiceability(parsed.data);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const cartSchema = z.strictObject({
  pincode: pincodeSchema,
  items: z.array(z.strictObject({
    productVariantId: z.string().trim().min(1).max(128),
    quantity: z.number().int().min(1).max(100),
  })).min(1).max(20).refine(items => new Set(items.map(i => i.productVariantId)).size === items.length),
});

router.post("/quote", async (req, res) => {
  const parsed = cartSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid shipping request." });
    return;
  }
  res.json({ success: true, data: await quoteShipping(parsed.data) });
});

export default router;
