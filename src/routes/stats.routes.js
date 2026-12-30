import { Router } from "express";
import { Category } from "../models/Category.js";
import { ServiceArea } from "../models/ServiceArea.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { asyncHandler } from "../utils/AppError.js";

const router = Router();

router.get(
  "/public",
  asyncHandler(async (_req, res) => {
    const [activeCategories, activeAreas, completedPickups, wasteAgg] = await Promise.all([
      Category.countDocuments({ active: true }),
      ServiceArea.countDocuments({ active: true }),
      CollectionRequest.countDocuments({ status: { $in: ["COMPLETED", "PAID", "COLLECTED", "AWAITING_PAYMENT"] } }),
      CollectionRequest.aggregate([
        { $unwind: "$items" },
        { $match: { "items.actualWeightKg": { $type: "number" } } },
        { $group: { _id: null, totalKg: { $sum: "$items.actualWeightKg" } } },
      ]),
    ]);

    const totalWasteCollectedKg = Number((wasteAgg?.[0]?.totalKg || 0).toFixed(2));

    res.json({
      success: true,
      data: {
        activeCategories,
        activeAreas,
        completedPickups,
        totalWasteCollectedKg,
      },
    });
  })
);

export default router;
