import type { ErrorRequestHandler } from "express";

export const errorHandler: ErrorRequestHandler = (
  _error,
  _req,
  res,
  _next
) => {
  console.error("Unhandled API error.");

  res.status(500).json({
    success: false,
    message: "An unexpected server error occurred."
  });
};
