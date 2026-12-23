import { Router } from "express";
import { z } from "zod";

import { checkPincodeServiceability } from "../services/shipping.service.js";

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

export default router;
