import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDb } from "../db/mongo.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";

const router = Router();

router.get("/me", requireAuth, (req, res) => {
  res.json({
    success: true,
    data: {
      user: req.user,
      token: req.auth,
    },
  });
});

function asString(v) { return typeof v === "string" ? v.trim() : ""; }

router.patch(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const name = asString(req.body?.name);
    const phoneNumber = asString(req.body?.phoneNumber);
    const image = asString(req.body?.image);

    const updates = {};
    if (req.body?.name !== undefined) {
      if (name.length < 2 || name.length > 80) {
        throw new AppError(400, "Name must be 2 to 80 characters.", "VALIDATION_ERROR", { name: "Name must be 2 to 80 characters." });
      }
      updates.name = name;
    }
    if (req.body?.phoneNumber !== undefined) {
      if (phoneNumber && !/^\+?[0-9\s\-()]{7,20}$/.test(phoneNumber)) {
        throw new AppError(400, "Enter a valid phone number.", "VALIDATION_ERROR", { phoneNumber: "Enter a valid phone number." });
      }
      updates.phoneNumber = phoneNumber || null;
    }
    if (req.body?.image !== undefined) {
      if (image && image.length > 2000) {
        throw new AppError(400, "Image URL is too long.", "VALIDATION_ERROR", { image: "Image URL is too long." });
      }
      updates.image = image || null;
    }

    if (Object.keys(updates).length === 0) {
      throw new AppError(400, "No valid fields were provided.", "VALIDATION_ERROR");
    }

    updates.updatedAt = new Date();
    const db = getDb();
    await db.collection("user").updateOne({ _id: new ObjectId(req.user.id) }, { $set: updates });
    const user = await db.collection("user").findOne({ _id: new ObjectId(req.user.id) });
    res.json({
      success: true,
      data: {
        user: {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: user.role ?? "customer",
          phoneNumber: user.phoneNumber ?? null,
          image: user.image ?? null,
          emailVerified: Boolean(user.emailVerified),
        },
      },
    });
  })
);

export default router;
