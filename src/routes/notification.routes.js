import { Router } from "express";
import mongoose from "mongoose";
import { Notification } from "../models/Notification.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";
import { serializeNotification } from "../utils/notifications.js";

const router = Router();
router.use(requireAuth);

router.get(
  "/notifications",
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
    const notifications = await Notification.find({
      userId: new mongoose.Types.ObjectId(req.user.id),
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();
    const unreadCount = await Notification.countDocuments({
      userId: new mongoose.Types.ObjectId(req.user.id),
      readAt: null,
    });
    res.json({ success: true, data: { unreadCount, notifications: notifications.map(serializeNotification) } });
  })
);

router.patch(
  "/notifications/read-all",
  asyncHandler(async (req, res) => {
    await Notification.updateMany(
      { userId: new mongoose.Types.ObjectId(req.user.id), readAt: null },
      { $set: { readAt: new Date() } }
    );
    res.json({ success: true, data: { ok: true } });
  })
);

export default router;
