import { Router } from "express";
import { ServiceArea } from "../models/ServiceArea.js";
import { asyncHandler } from "../utils/AppError.js";

const router = Router();

export function serializeArea(area) {
  return {
    id: String(area._id),
    name: area.name,
    city: area.city,
    description: area.description,
    active: area.active,
    createdAt: area.createdAt,
    updatedAt: area.updatedAt,
  };
}

// Public: customers may only choose active service areas.
router.get(
  "/areas",
  asyncHandler(async (_req, res) => {
    const areas = await ServiceArea.find({ active: true })
      .sort({ city: 1, name: 1 })
      .lean();

    res.json({ success: true, data: areas.map(serializeArea) });
  })
);

export default router;
