import { Router } from "express";
import mongoose from "mongoose";

const router = Router();

router.get("/health", (_req, res) => {
  const states = ["disconnected", "connected", "connecting", "disconnecting"];
  res.json({
    success: true,
    data: {
      status: "ok",
      database: states[mongoose.connection.readyState] ?? "unknown",
      timestamp: new Date().toISOString(),
    },
  });
});

export default router;
