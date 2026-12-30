import { Router } from "express";
import mongoose from "mongoose";
import { getDb } from "../db/mongo.js";
import { Category } from "../models/Category.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { ServiceArea } from "../models/ServiceArea.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";
import {
  CANCELLABLE_REQUEST_STATUSES,
  REASSIGNABLE_REQUEST_STATUSES,
  REJECTABLE_REQUEST_STATUSES,
  buildRequestListQuery,
  serializeRequest,
} from "../utils/requests.js";
import { createNotification } from "../utils/notifications.js";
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

// Requests in these statuses carry actual collection data or payment state.
const RECORD_REQUEST_STATUSES = [
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
  "COMPLETED",
];

// Statuses that may be deleted, provided no collection/payment record exists.
const DELETABLE_REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
  "REJECTED",
  "CANCELLED",
];

function validationError(field, message) {
  return new AppError(400, message, "VALIDATION_ERROR", { [field]: message });
}

function requestHasRecords(request) {
  if (RECORD_REQUEST_STATUSES.includes(request.status)) return true;
  if (request.collectedAt) return true;
  if (request.finalTotal !== null && request.finalTotal !== undefined) {
    return true;
  }
  if (request.paymentStatus && request.paymentStatus !== "UNPAID") return true;
  return (request.items ?? []).some(
    (item) =>
      item.actualWeightKg !== null && item.actualWeightKg !== undefined
  );
}

async function loadRequestOrThrow(id) {
  assertObjectId(id, "request identifier");
  const request = await CollectionRequest.findById(id).lean();
  if (!request) {
    throw new AppError(404, "Collection request not found", "REQUEST_NOT_FOUND");
  }
  return request;
}

async function findAssignableOperator(operatorIdRaw) {
  const operatorId = asString(operatorIdRaw);
  if (!mongoose.isValidObjectId(operatorId)) {
    throw validationError("operatorId", "Select a valid operator.");
  }

  const operator = await getDb()
    .collection("user")
    .findOne({
      _id: new mongoose.Types.ObjectId(operatorId),
      role: "operator",
    });

  if (!operator) {
    throw new AppError(404, "Operator not found", "OPERATOR_NOT_FOUND", {
      operatorId: "The selected operator no longer exists",
    });
  }
  if (operator.banned) {
    throw new AppError(
      400,
      "The selected operator account is deactivated. Choose an active operator.",
      "OPERATOR_INACTIVE",
      { operatorId: "Select an active operator" }
    );
  }
  return operator;
}

function buildOperatorSnapshot(operator, assignedAt = new Date()) {
  return {
    operatorId: operator._id,
    name: operator.name ?? "",
    email: operator.email ?? "",
    phoneNumber: operator.phoneNumber ?? null,
    assignedAt,
  };
}

async function updateRequestFromStatus(requestId, expectedStatus, update) {
  const updated = await CollectionRequest.findOneAndUpdate(
    {
      _id: new mongoose.Types.ObjectId(requestId),
      status: expectedStatus,
    },
    update,
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError(
      409,
      "This request was updated by another action. Refresh and try again.",
      "REQUEST_CONFLICT"
    );
  }
  return updated;
}

router.get(
  "/requests",
  asyncHandler(async (req, res) => {
    const { filter, sort } = buildRequestListQuery(req.query, [
      "requestNumber",
      "customer.name",
      "customer.email",
    ]);
    const wantsPage = req.query.page !== undefined || req.query.limit !== undefined;
    if (!wantsPage) {
      const requests = await CollectionRequest.find(filter).sort(sort).lean();
      return res.json({ success: true, data: requests.map(serializeRequest) });
    }

    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const skip = (page - 1) * limit;
    const [total, requests] = await Promise.all([
      CollectionRequest.countDocuments(filter),
      CollectionRequest.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    ]);
    res.json({
      success: true,
      data: requests.map(serializeRequest),
      meta: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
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

router.post(
  "/requests/:id/approve",
  asyncHandler(async (req, res) => {
    const existing = await loadRequestOrThrow(req.params.id);
    const operator = await findAssignableOperator(req.body?.operatorId);

    if (existing.status !== "REQUESTED") {
      throw new AppError(
        409,
        "Only requests awaiting review (Requested) can be approved and assigned.",
        "REQUEST_NOT_APPROVABLE",
        { status: existing.status }
      );
    }

    const now = new Date();
    const operatorName = operator.name || operator.email;
    const updated = await updateRequestFromStatus(
      existing._id,
      "REQUESTED",
      {
        $set: {
          status: "APPROVED",
          operator: buildOperatorSnapshot(operator, now),
          rejectionReason: null,
          rejectedAt: null,
        },
        $push: {
          statusHistory: {
            status: "APPROVED",
            at: now,
            note: `Approved and assigned to ${operatorName}`.slice(0, 300),
          },
        },
      }
    );

    await Promise.all([
      createNotification({
        userId: updated.customer.userId,
        role: "customer",
        type: "request.approved",
        title: "Pickup request approved",
        message: `Your request ${updated.requestNumber} was approved and assigned to an operator.`,
        requestId: updated._id,
        requestNumber: updated.requestNumber,
      }),
      createNotification({
        userId: updated.operator.operatorId,
        role: "operator",
        type: "request.assigned",
        title: "New request assigned",
        message: `Request ${updated.requestNumber} was assigned to you.`,
        requestId: updated._id,
        requestNumber: updated.requestNumber,
      }),
    ]);

    res.json({
      success: true,
      data: serializeRequest(updated),
      message: `Request approved and assigned to ${operatorName}.`,
    });
  })
);

router.patch(
  "/requests/:id/reassign",
  asyncHandler(async (req, res) => {
    const existing = await loadRequestOrThrow(req.params.id);
    const operator = await findAssignableOperator(req.body?.operatorId);

    if (!REASSIGNABLE_REQUEST_STATUSES.includes(existing.status)) {
      throw new AppError(
        409,
        "Operators can only be reassigned before collection starts (Approved or Scheduled requests).",
        "REQUEST_NOT_REASSIGNABLE",
        { status: existing.status }
      );
    }

    const currentOperatorId = existing.operator?.operatorId
      ? String(existing.operator.operatorId)
      : null;
    if (currentOperatorId === String(operator._id)) {
      throw new AppError(
        400,
        "This operator is already assigned to the request. Choose a different operator.",
        "SAME_OPERATOR",
        { operatorId: "Select a different operator" }
      );
    }

    const now = new Date();
    const previousName =
      existing.operator?.name || existing.operator?.email || null;
    const nextName = operator.name || operator.email;
    const note = previousName
      ? `Operator reassigned from ${previousName} to ${nextName}`
      : `Operator assigned to ${nextName}`;

    const updated = await updateRequestFromStatus(existing._id, existing.status, {
      $set: {
        operator: buildOperatorSnapshot(operator, now),
        rejectionReason: null,
        rejectedAt: null,
      },
      $push: {
        statusHistory: {
          status: existing.status,
          at: now,
          note: note.slice(0, 300),
        },
      },
    });

    res.json({
      success: true,
      data: serializeRequest(updated),
      message: `Operator reassigned to ${nextName}.`,
    });
  })
);

router.patch(
  "/requests/:id/reject",
  asyncHandler(async (req, res) => {
    const existing = await loadRequestOrThrow(req.params.id);

    if (!REJECTABLE_REQUEST_STATUSES.includes(existing.status)) {
      throw new AppError(
        409,
        "Only requests where collection has not started can be rejected.",
        "REQUEST_NOT_REJECTABLE",
        { status: existing.status }
      );
    }

    const reason = asString(req.body?.reason);
    if (reason.length < 3 || reason.length > 300) {
      throw validationError(
        "reason",
        "Enter a rejection reason between 3 and 300 characters."
      );
    }

    const now = new Date();
    const previousOperator =
      existing.operator?.name || existing.operator?.email || null;
    const note = `Rejected by admin${
      previousOperator ? ` (previously assigned to ${previousOperator})` : ""
    }: ${reason}`;

    const updated = await updateRequestFromStatus(existing._id, existing.status, {
      $set: {
        status: "REJECTED",
        rejectionReason: reason,
        rejectedAt: now,
        operator: null,
        scheduledDate: null,
        scheduledTimeSlot: null,
      },
      $push: {
        statusHistory: {
          status: "REJECTED",
          at: now,
          note: note.slice(0, 300),
        },
      },
    });

    await createNotification({
      userId: updated.customer.userId,
      role: "customer",
      type: "request.rejected",
      title: "Pickup request rejected",
      message: `Your request ${updated.requestNumber} was rejected. Reason: ${updated.rejectionReason}`,
      requestId: updated._id,
      requestNumber: updated.requestNumber,
    });

    res.json({
      success: true,
      data: serializeRequest(updated),
      message: "Request rejected and the rejection reason was saved.",
    });
  })
);

router.patch(
  "/requests/:id/cancel",
  asyncHandler(async (req, res) => {
    const existing = await loadRequestOrThrow(req.params.id);

    if (!CANCELLABLE_REQUEST_STATUSES.includes(existing.status)) {
      throw new AppError(
        409,
        "This request can no longer be cancelled because collection has already started or the request is closed.",
        "REQUEST_NOT_CANCELLABLE",
        { status: existing.status }
      );
    }

    const reason = asString(req.body?.reason);
    if (reason.length > 300) {
      throw validationError(
        "reason",
        "Cancellation reason cannot exceed 300 characters."
      );
    }

    const now = new Date();
    const updated = await updateRequestFromStatus(existing._id, existing.status, {
      $set: {
        status: "CANCELLED",
        cancelledAt: now,
        cancellationReason: reason || null,
        operator: null,
        scheduledDate: null,
        scheduledTimeSlot: null,
      },
      $push: {
        statusHistory: {
          status: "CANCELLED",
          at: now,
          note: reason || "Cancelled by admin",
        },
      },
    });

    res.json({
      success: true,
      data: serializeRequest(updated),
      message: "Collection request cancelled successfully.",
    });
  })
);

router.delete(
  "/requests/:id",
  asyncHandler(async (req, res) => {
    const existing = await loadRequestOrThrow(req.params.id);

    if (requestHasRecords(existing)) {
      throw new AppError(
        409,
        "This request contains collection or payment records and cannot be deleted.",
        "REQUEST_HAS_RECORDS",
        { status: existing.status, paymentStatus: existing.paymentStatus }
      );
    }

    if (!DELETABLE_REQUEST_STATUSES.includes(existing.status)) {
      throw new AppError(
        409,
        "This request can no longer be deleted.",
        "REQUEST_NOT_DELETABLE",
        { status: existing.status }
      );
    }

    const deleted = await CollectionRequest.findOneAndDelete({
      _id: existing._id,
      status: { $in: DELETABLE_REQUEST_STATUSES },
      collectedAt: null,
      finalTotal: null,
      paymentStatus: "UNPAID",
      $nor: [{ items: { $elemMatch: { actualWeightKg: { $ne: null } } } }],
    });

    if (!deleted) {
      throw new AppError(
        409,
        "This request changed and can no longer be deleted. Refresh and try again.",
        "REQUEST_NOT_DELETABLE"
      );
    }

    res.json({
      success: true,
      data: { action: "deleted", id: String(existing._id) },
      message: "Collection request deleted successfully.",
    });
  })
);

export default router;
