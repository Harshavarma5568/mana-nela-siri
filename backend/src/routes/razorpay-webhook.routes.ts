import { Router } from "express";
import {
  RazorpayWebhookError,
  receiveRazorpayWebhook
} from "../services/razorpay-webhook.service.js";

const router = Router();

router.post("/", async (req, res, next) => {
  try {
    if (!Buffer.isBuffer(req.body)) {
      res.status(400).json({
        success: false,
        message: "Raw webhook request body is required."
      });
      return;
    }

    const result = await receiveRazorpayWebhook(
      req.body,
      req.get("x-razorpay-signature"),
      req.get("x-razorpay-event-id")
    );

    res.status(200).json({
      success: true,
      message: result.duplicate
        ? "Webhook event already received."
        : "Webhook event received.",
      data: result
    });
  } catch (error) {
    if (error instanceof RazorpayWebhookError) {
      res.status(400).json({
        success: false,
        message: error.message
      });
      return;
    }

    next(error);
  }
});

export default router;
