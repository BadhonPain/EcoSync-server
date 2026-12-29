import { Router } from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (!file.mimetype?.startsWith("image/")) {
      cb(new AppError(400, "Only image files are allowed.", "INVALID_IMAGE_TYPE"));
      return;
    }
    cb(null, true);
  },
});

router.post(
  "/uploads/image",
  requireAuth,
  upload.single("image"),
  asyncHandler(async (req, res) => {
    if (!env.imgbbApiKey) {
      throw new AppError(503, "Image upload is not configured. Add IMGBB_API_KEY to the server environment.", "IMGBB_NOT_CONFIGURED");
    }
    if (!req.file?.buffer) {
      throw new AppError(400, "Please select an image file to upload.", "IMAGE_REQUIRED");
    }

    const form = new FormData();
    form.append("image", req.file.buffer.toString("base64"));

    const response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.imgbbApiKey)}`, {
      method: "POST",
      body: form,
    });

    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.success || !json?.data?.url) {
      throw new AppError(502, "Image upload failed. Please try again.", "IMGBB_UPLOAD_FAILED");
    }

    res.status(201).json({
      success: true,
      data: {
        url: json.data.url,
        displayUrl: json.data.display_url || json.data.url,
        deleteUrl: json.data.delete_url || null,
      },
    });
  })
);

export default router;
