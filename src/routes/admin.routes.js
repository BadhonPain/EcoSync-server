import { Router } from "express";
import mongoose from "mongoose";
import { Category } from "../models/Category.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { ServiceArea } from "../models/ServiceArea.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";
import {
  buildRequestListQuery,
  serializeRequest,
} from "../utils/requests.js";
import { serializeCategory } from "./category.routes.js";
import { serializeArea } from "./area.routes.js";

const router = Router();

router.use(requireAuth, requireRole("admin"));

function assertObjectId(id, label = "identifier") {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, `The provided ${label} is invalid`, "INVALID_IDENTIFIER");
  }
}

function asString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isProvided(body, key) {
  return Object.prototype.hasOwnProperty.call(body ?? {}, key);
}

function parseExamples(value) {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : null;

  if (!raw) {
    throw new AppError(
      400,
      "Accepted examples must be a list of materials",
      "VALIDATION_ERROR",
      { acceptedExamples: "Provide accepted examples as a list or comma-separated text" }
    );
  }

  const cleaned = raw
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);

  if (cleaned.length > 30) {
    throw new AppError(
      400,
      "Too many accepted examples",
      "VALIDATION_ERROR",
      { acceptedExamples: "Add at most 30 accepted examples" }
    );
  }
  if (cleaned.some((item) => item.length > 100)) {
    throw new AppError(
      400,
      "Accepted examples are too long",
      "VALIDATION_ERROR",
      { acceptedExamples: "Each accepted example must be 100 characters or fewer" }
    );
  }

  return cleaned;
}

function normalizeActive(value, fallback = true) {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === undefined || value === null) return fallback;
  throw new AppError(400, "Active status must be true or false", "VALIDATION_ERROR", {
    active: "Active status must be true or false",
  });
}

function slugify(value) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70);
}

async function generateUniqueSlug(name, excludeId) {
  const base = slugify(name) || `category-${Date.now()}`;
  let candidate = base;
  let counter = 2;

  while (
    await Category.exists({
      slug: candidate,
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    })
  ) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }

  return candidate;
}

/**
 * Builds a validated update object for a category create (existing = null)
 * or partial update (existing = document). Returns the fields to persist.
 */
function buildCategoryFields(body, existing = null) {
  const input = body ?? {};
  const fields = {};
  const creating = !existing;

  if (creating || isProvided(input, "name")) {
    const name = asString(input.name);
    if (name.length < 2 || name.length > 80) {
      throw new AppError(400, "Category name must be 2 to 80 characters", "VALIDATION_ERROR", {
        name: "Category name must be 2 to 80 characters",
      });
    }
    fields.name = name;
  }

  if (creating || isProvided(input, "description")) {
    const description = asString(input.description);
    if (description.length < 1 || description.length > 2000) {
      throw new AppError(
        400,
        "Category description is required and must be 2000 characters or fewer",
        "VALIDATION_ERROR",
        { description: "Enter a description up to 2000 characters" }
      );
    }
    fields.description = description;
  }

  if (isProvided(input, "shortDescription")) {
    const shortDescription = asString(input.shortDescription);
    if (shortDescription.length > 180) {
      throw new AppError(400, "Short description cannot exceed 180 characters", "VALIDATION_ERROR", {
        shortDescription: "Short description cannot exceed 180 characters",
      });
    }
    fields.shortDescription = shortDescription;
  }

  if (isProvided(input, "image")) {
    const image = asString(input.image);
    if (
      image.length === 0 ||
      image.length > 2000 ||
      !/^(https?:\/\/|\/)/i.test(image)
    ) {
      throw new AppError(
        400,
        "Image must be an http(s) URL or a site-relative path",
        "VALIDATION_ERROR",
        { image: "Provide an image URL starting with https:// or /" }
      );
    }
    fields.image = image;
  }

  if (creating || isProvided(input, "pricePerKg")) {
    const pricePerKg = Number(input.pricePerKg);
    if (!Number.isFinite(pricePerKg) || pricePerKg < 0 || pricePerKg > 100000) {
      throw new AppError(400, "Price per kg must be a valid non-negative number", "VALIDATION_ERROR", {
        pricePerKg: "Enter a price between 0 and 100000",
      });
    }
    fields.pricePerKg = Math.round(pricePerKg * 100) / 100;
  }

  if (isProvided(input, "active")) {
    fields.active = normalizeActive(input.active, existing?.active ?? true);
  } else if (creating) {
    fields.active = true;
  }

  if (isProvided(input, "acceptedExamples")) {
    fields.acceptedExamples = parseExamples(input.acceptedExamples);
  } else if (creating) {
    fields.acceptedExamples = [];
  }

  // Keep public cards meaningful even if the admin leaves short description blank.
  if (creating || isProvided(input, "description") || isProvided(input, "shortDescription")) {
    const description =
      fields.description ?? existing.description ?? "";
    const shortDescription =
      fields.shortDescription || existing?.shortDescription || "";
    if (!shortDescription) {
      const derived = description.slice(0, 157);
      fields.shortDescription =
        description.length > 157 ? `${derived}...` : derived;
    }
  }

  return fields;
}

function buildAreaFields(body, existing = null) {
  const input = body ?? {};
  const fields = {};
  const creating = !existing;

  if (creating || isProvided(input, "name")) {
    const name = asString(input.name);
    if (name.length < 2 || name.length > 100) {
      throw new AppError(400, "Area name must be 2 to 100 characters", "VALIDATION_ERROR", {
        name: "Area name must be 2 to 100 characters",
      });
    }
    fields.name = name;
  }

  if (creating || isProvided(input, "city")) {
    const city = asString(input.city);
    if (city.length < 2 || city.length > 100) {
      throw new AppError(400, "City or district must be 2 to 100 characters", "VALIDATION_ERROR", {
        city: "City or district must be 2 to 100 characters",
      });
    }
    fields.city = city;
  }

  if (creating || isProvided(input, "description")) {
    const description = asString(input.description);
    if (description.length < 1 || description.length > 500) {
      throw new AppError(
        400,
        "Area description is required and must be 500 characters or fewer",
        "VALIDATION_ERROR",
        { description: "Enter a short description up to 500 characters" }
      );
    }
    fields.description = description;
  }

  if (isProvided(input, "active")) {
    fields.active = normalizeActive(input.active, existing?.active ?? true);
  } else if (creating) {
    fields.active = true;
  }

  return fields;
}

// Kept for the admin workspace placeholder until the full overview is added.
router.get("/overview", (req, res) => {
  res.json({
    success: true,
    data: {
      role: "admin",
      message: "Admin API access verified",
      user: {
        id: req.user.id,
        name: req.user.name,
        email: req.user.email,
      },
    },
  });
});

/* ------------------------------ Categories ------------------------------ */

router.get(
  "/categories",
  asyncHandler(async (_req, res) => {
    const categories = await Category.find({}).sort({ name: 1 }).lean();
    res.json({ success: true, data: categories.map(serializeCategory) });
  })
);

router.get(
  "/categories/:id",
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id);
    const category = await Category.findById(req.params.id).lean();
    if (!category) {
      throw new AppError(404, "Waste category not found", "CATEGORY_NOT_FOUND");
    }
    res.json({ success: true, data: serializeCategory(category) });
  })
);

router.post(
  "/categories",
  asyncHandler(async (req, res) => {
    const fields = buildCategoryFields(req.body);
    const slug = await generateUniqueSlug(fields.name);
    const category = await Category.create({ ...fields, slug });
    res.status(201).json({ success: true, data: serializeCategory(category) });
  })
);

router.patch(
  "/categories/:id",
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id);
    const existing = await Category.findById(req.params.id);
    if (!existing) {
      throw new AppError(404, "Waste category not found", "CATEGORY_NOT_FOUND");
    }

    const fields = buildCategoryFields(req.body, existing);
    if (Object.keys(fields).length === 0) {
      throw new AppError(400, "No valid fields were provided", "VALIDATION_ERROR");
    }

    Object.assign(existing, fields);
    await existing.save();
    res.json({ success: true, data: serializeCategory(existing) });
  })
);

router.delete(
  "/categories/:id",
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id);
    const category = await Category.findById(req.params.id);
    if (!category) {
      throw new AppError(404, "Waste category not found", "CATEGORY_NOT_FOUND");
    }

    const usedInRequests = await mongoose.connection
      .collection("collectionrequests")
      .findOne({ "items.categoryId": category._id });

    if (usedInRequests) {
      if (category.active) {
        category.active = false;
        await category.save();
      }
      return res.json({
        success: true,
        data: {
          action: "deactivated",
          category: serializeCategory(category),
        },
        message:
          "This category is used in collection records, so it was deactivated instead of deleted.",
      });
    }

    await category.deleteOne();
    return res.json({
      success: true,
      data: { action: "deleted", id: String(category._id) },
      message: "Category deleted successfully.",
    });
  })
);

/* ----------------------------- Service areas ---------------------------- */

router.get(
  "/areas",
  asyncHandler(async (_req, res) => {
    const areas = await ServiceArea.find({}).sort({ city: 1, name: 1 }).lean();
    res.json({ success: true, data: areas.map(serializeArea) });
  })
);

router.post(
  "/areas",
  asyncHandler(async (req, res) => {
    const fields = buildAreaFields(req.body);
    const area = await ServiceArea.create(fields);
    res.status(201).json({ success: true, data: serializeArea(area) });
  })
);

router.patch(
  "/areas/:id",
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id);
    const existing = await ServiceArea.findById(req.params.id);
    if (!existing) {
      throw new AppError(404, "Service area not found", "AREA_NOT_FOUND");
    }

    const fields = buildAreaFields(req.body, existing);
    if (Object.keys(fields).length === 0) {
      throw new AppError(400, "No valid fields were provided", "VALIDATION_ERROR");
    }

    Object.assign(existing, fields);
    await existing.save();
    res.json({ success: true, data: serializeArea(existing) });
  })
);

router.delete(
  "/areas/:id",
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id);
    const area = await ServiceArea.findById(req.params.id);
    if (!area) {
      throw new AppError(404, "Service area not found", "AREA_NOT_FOUND");
    }

    const usedInRequests = await mongoose.connection
      .collection("collectionrequests")
      .findOne({ "pickup.areaId": area._id });

    if (usedInRequests) {
      if (area.active) {
        area.active = false;
        await area.save();
      }
      return res.json({
        success: true,
        data: {
          action: "deactivated",
          area: serializeArea(area),
        },
        message:
          "This area is used in collection records, so it was deactivated instead of deleted.",
      });
    }

    await area.deleteOne();
    return res.json({
      success: true,
      data: { action: "deleted", id: String(area._id) },
      message: "Service area deleted successfully.",
    });
  })
);

/* --------------------------- Collection requests -------------------------- */

router.get(
  "/requests",
  asyncHandler(async (req, res) => {
    const { filter, sort } = buildRequestListQuery(req.query, [
      "requestNumber",
      "customer.name",
      "customer.email",
    ]);
    const requests = await CollectionRequest.find(filter).sort(sort).lean();
    res.json({ success: true, data: requests.map(serializeRequest) });
  })
);

router.get(
  "/requests/:id",
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, "request identifier");
    const request = await CollectionRequest.findById(req.params.id).lean();
    if (!request) {
      throw new AppError(404, "Collection request not found", "REQUEST_NOT_FOUND");
    }
    res.json({ success: true, data: serializeRequest(request) });
  })
);

export default router;
