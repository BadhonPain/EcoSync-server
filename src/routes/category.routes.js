import { Router } from "express";
import { Category } from "../models/Category.js";
import { AppError } from "../utils/AppError.js";

const router = Router();

export function serializeCategory(category) {
  return {
    id: String(category._id),
    name: category.name,
    slug: category.slug,
    shortDescription: category.shortDescription,
    description: category.description,
    image: category.image,
    pricePerKg: category.pricePerKg,
    acceptedExamples: category.acceptedExamples ?? [],
    active: category.active,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
}

// Public: only active waste categories are exposed to visitors.
router.get("/categories", async (_req, res, next) => {
  try {
    const categories = await Category.find({ active: true })
      .sort({ name: 1 })
      .lean();
    res.json({ success: true, data: categories.map(serializeCategory) });
  } catch (error) {
    next(error);
  }
});

router.get("/categories/:slug", async (req, res, next) => {
  try {
    const category = await Category.findOne({
      slug: req.params.slug.toLowerCase(),
      active: true,
    }).lean();

    if (!category) {
      throw new AppError(404, "Waste category not found", "CATEGORY_NOT_FOUND");
    }

    res.json({ success: true, data: serializeCategory(category) });
  } catch (error) {
    next(error);
  }
});

export default router;
