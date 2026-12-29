import { Router } from "express";
import mongoose from "mongoose";

const router = Router();

const STATES = ["disconnected", "connected", "connecting", "disconnecting"];

router.get("/health", (_req, res) => {
  const readyState = mongoose.connection.readyState;
  const connected = readyState === 1;
  const timestamp = new Date().toISOString();

  if (!connected) {
    return res.status(503).json({
      success: false,
      data: {
        status: "unavailable",
        database: STATES[readyState] ?? "unknown",
        timestamp,
      },
      error: {
        code: "DATABASE_UNAVAILABLE",
        message: "The database is not connected",
      },
    });
  }

  return res.json({
    success: true,
    data: {
      status: "ok",
      database: "connected",
      databaseName: mongoose.connection.name,
      timestamp,
    },
  });
});

export default router;
