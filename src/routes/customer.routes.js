import { randomBytes } from "node:crypto";
import { Router } from "express";
import mongoose from "mongoose";
import { Category } from "../models/Category.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { ServiceArea } from "../models/ServiceArea.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";
import {
  CANCELLABLE_REQUEST_STATUSES,
  MAX_REQUEST_ITEMS,
  PICKUP_TIME_SLOTS,
  REQUEST_STATUSES,
  buildRequestListQuery,
  serializeRequest,
} from "../utils/requests.js";

const router = Router();

router.use(requireAuth, requireRole("customer"));

function validationError(field, message) {
  return new AppError(400, message, "VALIDATION_ERROR", { [field]: message });
}

function asString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function assertObjectId(id, label = "identifier") {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, `The provided ${label} is invalid`, "INVALID_IDENTIFIER");
  }
}

function isValidDateOnly(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function todayDateOnly() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

function validateOptionalImage(value, field, label) {
  const image = asString(value);
  if (!image) return null;
  if (image.length > 2000 || !/^(https?:\/\/|\/)/i.test(image)) {
    throw validationError(
      field,
      `${label} must be an http(s) URL or a site-relative path.`
    );
  }
  return image;
}

/**
 * Generates a short, human-readable request number, e.g. ECO-261229-A1B2C3.
 * Uniqueness is enforced by the unique index on requestNumber.
 */
function generateRequestNumber() {
  const now = new Date();
  const datePart = [
    String(now.getFullYear()).slice(-2),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");
  return `ECO-${datePart}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

/**
 * Validates the customer's request payload against live admin-managed data
 * and snapshots category / area / price information for the new request.
 */
async function buildRequestPayload(body, user) {
  const input = body ?? {};
  const rawItems = Array.isArray(input.items) ? input.items : null;

  if (!rawItems || rawItems.length === 0) {
    throw validationError("items", "Select at least one waste category.");
  }
  if (rawItems.length > MAX_REQUEST_ITEMS) {
    throw validationError(
      "items",
      `You can select up to ${MAX_REQUEST_ITEMS} waste categories per request.`
    );
  }

  const categoryIds = [];
  const seen = new Set();
  for (const raw of rawItems) {
    const categoryId = asString(raw?.categoryId);
    if (!mongoose.isValidObjectId(categoryId)) {
      throw validationError("items", "One or more selected categories are invalid.");
    }
    if (seen.has(categoryId)) {
      throw validationError(
        "items",
        "Each waste category can only be added once per request."
      );
    }
    seen.add(categoryId);
    categoryIds.push(new mongoose.Types.ObjectId(categoryId));
  }

  const categories = await Category.find({ _id: { $in: categoryIds } }).lean();
  const categoryMap = new Map(
    categories.map((category) => [String(category._id), category])
  );

  const unavailable = categoryIds.some((id) => {
    const category = categoryMap.get(String(id));
    return !category || !category.active;
  });
  if (unavailable) {
    throw new AppError(
      400,
      "One or more selected waste categories are no longer available. Please refresh and choose again.",
      "CATEGORY_UNAVAILABLE",
      { items: "One or more selected categories are inactive or no longer available." }
    );
  }

  const items = rawItems.map((raw) => {
    const category = categoryMap.get(asString(raw.categoryId));
    const weight = Number(raw.estimatedWeightKg);
    if (!Number.isFinite(weight) || weight < 0.1 || weight > 10000) {
      throw validationError(
        "items",
        `Enter an estimated weight between 0.1 and 10000 kg for ${category.name}.`
      );
    }

    const description = asString(raw.description);
    if (description.length > 300) {
      throw validationError(
        "items",
        `Description for ${category.name} cannot exceed 300 characters.`
      );
    }

    const imageUrl = validateOptionalImage(
      raw.imageUrl,
      "imageUrl",
      `${category.name} image`
    );

    return {
      categoryId: category._id,
      name: category.name,
      image: category.image,
      pricePerKg: category.pricePerKg,
      estimatedWeightKg: Math.round(weight * 100) / 100,
      description,
      imageUrl,
      actualWeightKg: null,
    };
  });

  const pickupInput =
    input.pickup && typeof input.pickup === "object" ? input.pickup : {};

  const address = asString(pickupInput.address);
  if (address.length < 5 || address.length > 300) {
    throw validationError(
      "address",
      "Pickup address must be between 5 and 300 characters."
    );
  }

  const areaId = asString(pickupInput.areaId);
  if (!mongoose.isValidObjectId(areaId)) {
    throw validationError("areaId", "Select an active service area.");
  }
  const area = await ServiceArea.findOne({
    _id: new mongoose.Types.ObjectId(areaId),
    active: true,
  }).lean();
  if (!area) {
    throw new AppError(
      400,
      "The selected service area is not available for pickups. Please choose an active area.",
      "AREA_UNAVAILABLE",
      { areaId: "Please select an active service area." }
    );
  }

  const preferredDate = asString(pickupInput.preferredDate);
  if (!isValidDateOnly(preferredDate)) {
    throw validationError(
      "preferredDate",
      "Choose a valid preferred pickup date (YYYY-MM-DD)."
    );
  }
  if (preferredDate < todayDateOnly()) {
    throw validationError(
      "preferredDate",
      "Preferred pickup date cannot be in the past."
    );
  }

  const preferredTimeSlot = asString(pickupInput.preferredTimeSlot);
  if (!PICKUP_TIME_SLOTS.includes(preferredTimeSlot)) {
    throw validationError(
      "preferredTimeSlot",
      "Choose one of the available pickup time slots."
    );
  }

  const instructions = asString(pickupInput.instructions);
  if (instructions.length > 1000) {
    throw validationError(
      "instructions",
      "Additional instructions cannot exceed 1000 characters."
    );
  }

  const estimatedTotal = roundMoney(
    items.reduce(
      (total, item) => total + item.estimatedWeightKg * item.pricePerKg,
      0
    )
  );

  return {
    customer: {
      userId: new mongoose.Types.ObjectId(user.id),
      name: user.name,
      email: user.email,
      phoneNumber: user.phoneNumber ?? null,
    },
    items,
    pickup: {
      address,
      areaId: area._id,
      areaName: area.name,
      city: area.city,
      preferredDate,
      preferredTimeSlot,
      instructions,
    },
    estimatedTotal,
    finalTotal: null,
    status: "REQUESTED",
    paymentStatus: "UNPAID",
    scheduledDate: null,
    scheduledTimeSlot: null,
    operator: null,
  };
}

/**
 * Dashboard overview for the logged-in customer. Every number is derived from
 * that customer's own collection requests.
 */
router.get(
  "/overview",
  asyncHandler(async (req, res) => {
    const customerId = new mongoose.Types.ObjectId(req.user.id);
    const requests = await CollectionRequest.find({ "customer.userId": customerId })
      .sort({ createdAt: -1, _id: -1 })
      .lean();

    const statusCounts = Object.fromEntries(
      REQUEST_STATUSES.map((status) => [status, 0])
    );
    let totalWasteCollectedKg = 0;
    let totalAmountPaid = 0;

    for (const request of requests) {
      if (typeof request.status === "string") {
        statusCounts[request.status] = (statusCounts[request.status] ?? 0) + 1;
      }

      for (const item of request.items ?? []) {
        if (
          typeof item.actualWeightKg === "number" &&
          Number.isFinite(item.actualWeightKg)
        ) {
          totalWasteCollectedKg += item.actualWeightKg;
        }
      }

      if (request.paymentStatus === "PAID") {
        const paidAmount = Number.isFinite(request.finalTotal)
          ? request.finalTotal
          : Number.isFinite(request.estimatedTotal)
            ? request.estimatedTotal
            : 0;
        totalAmountPaid += paidAmount;
      }
    }

    res.json({
      success: true,
      data: {
        role: "customer",
        message: "Customer overview loaded",
        user: {
          id: req.user.id,
          name: req.user.name,
          email: req.user.email,
          phoneNumber: req.user.phoneNumber ?? null,
        },
        stats: {
          totalRequests: requests.length,
          pendingRequests:
            (statusCounts.REQUESTED ?? 0) + (statusCounts.APPROVED ?? 0),
          scheduledPickups: statusCounts.SCHEDULED ?? 0,
          completedCollections: statusCounts.COMPLETED ?? 0,
          totalWasteCollectedKg:
            Math.round((totalWasteCollectedKg + Number.EPSILON) * 100) / 100,
          totalAmountPaid: roundMoney(totalAmountPaid),
        },
        statusCounts,
        recentRequests: requests.slice(0, 5).map(serializeRequest),
        generatedAt: new Date().toISOString(),
      },
    });
  })
);

router.post(
  "/requests",
  asyncHandler(async (req, res) => {
    const payload = await buildRequestPayload(req.body, req.user);
    const now = new Date();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const created = await CollectionRequest.create({
          ...payload,
          requestNumber: generateRequestNumber(),
          statusHistory: [
            {
              status: "REQUESTED",
              at: now,
              note: "Request submitted by customer",
            },
          ],
        });

        return res.status(201).json({
          success: true,
          data: serializeRequest(created),
          message: "Waste pickup request submitted successfully.",
        });
      } catch (error) {
        const duplicateNumber =
          error?.code === 11000 &&
          (error?.keyPattern?.requestNumber || error?.keyValue?.requestNumber);
        if (!duplicateNumber) throw error;
      }
    }

    throw new AppError(
      500,
      "We could not generate a unique request number. Please try again.",
      "REQUEST_NUMBER_GENERATION_FAILED"
    );
  })
);

router.get(
  "/requests",
  asyncHandler(async (req, res) => {
    const { filter, sort } = buildRequestListQuery(req.query, ["requestNumber"]);
    filter["customer.userId"] = new mongoose.Types.ObjectId(req.user.id);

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
    const request = await CollectionRequest.findOne({
      _id: new mongoose.Types.ObjectId(req.params.id),
      "customer.userId": new mongoose.Types.ObjectId(req.user.id),
    }).lean();

    if (!request) {
      throw new AppError(404, "Collection request not found", "REQUEST_NOT_FOUND");
    }

    res.json({ success: true, data: serializeRequest(request) });
  })
);

router.patch(
  "/requests/:id/cancel",
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, "request identifier");

    const reason = asString(req.body?.reason);
    if (reason.length > 300) {
      throw validationError(
        "reason",
        "Cancellation reason cannot exceed 300 characters."
      );
    }

    const now = new Date();
    const customerId = new mongoose.Types.ObjectId(req.user.id);

    const updated = await CollectionRequest.findOneAndUpdate(
      {
        _id: new mongoose.Types.ObjectId(req.params.id),
        "customer.userId": customerId,
        status: { $in: CANCELLABLE_REQUEST_STATUSES },
      },
      {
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
            note: reason || "Cancelled by customer",
          },
        },
      },
      { new: true }
    ).lean();

    if (!updated) {
      const existing = await CollectionRequest.findOne({
        _id: new mongoose.Types.ObjectId(req.params.id),
        "customer.userId": customerId,
      })
        .select({ status: 1 })
        .lean();

      if (!existing) {
        throw new AppError(404, "Collection request not found", "REQUEST_NOT_FOUND");
      }

      throw new AppError(
        409,
        "This request can no longer be cancelled because collection has already started or the request is closed.",
        "REQUEST_NOT_CANCELLABLE",
        { status: existing.status }
      );
    }

    res.json({
      success: true,
      data: serializeRequest(updated),
      message: "Collection request cancelled successfully.",
    });
  })
);

router.post(
  "/requests/:id/pay",
  asyncHandler(async (req, res) => {
    assertObjectId(req.params.id, "request identifier");
    const outcome = asString(req.body?.outcome || "success").toLowerCase();
    if (!["success", "failed", "pending"].includes(outcome)) {
      throw validationError("outcome", "Payment outcome must be success, failed, or pending.");
    }

    const customerId = new mongoose.Types.ObjectId(req.user.id);
    const request = await CollectionRequest.findOne({
      _id: new mongoose.Types.ObjectId(req.params.id),
      "customer.userId": customerId,
    }).lean();

    if (!request) {
      throw new AppError(404, "Collection request not found", "REQUEST_NOT_FOUND");
    }
    if (request.status !== "AWAITING_PAYMENT") {
      throw new AppError(
        409,
        "Payment is only available for requests that are awaiting payment.",
        "PAYMENT_NOT_AVAILABLE",
        { status: request.status, paymentStatus: request.paymentStatus }
      );
    }

    const now = new Date();
    let set;
    let history;
    let message;

    if (outcome === "pending") {
      set = { paymentStatus: "PENDING" };
      history = { status: request.status, at: now, note: "Payment initiated and pending confirmation" };
      message = "Payment is pending confirmation.";
    } else if (outcome === "failed") {
      set = { paymentStatus: "FAILED" };
      history = { status: request.status, at: now, note: "Payment attempt failed" };
      message = "Payment failed. You can try again.";
    } else {
      set = { status: "PAID", paymentStatus: "PAID" };
      history = { status: "PAID", at: now, note: "Customer payment completed" };
      message = "Payment completed successfully.";
    }

    const updated = await CollectionRequest.findOneAndUpdate(
      {
        _id: request._id,
        "customer.userId": customerId,
        status: "AWAITING_PAYMENT",
      },
      { $set: set, $push: { statusHistory: history } },
      { new: true }
    ).lean();

    if (!updated) {
      throw new AppError(409, "This request was updated by another action. Refresh and try again.", "REQUEST_CONFLICT");
    }

    res.json({ success: true, data: serializeRequest(updated), message });
  })
);

export default router;
