import { Router } from "express";
import mongoose from "mongoose";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";
import {
  PICKUP_TIME_SLOTS,
  REQUEST_STATUSES,
  buildRequestListQuery,
  serializeRequest,
} from "../utils/requests.js";
import { createNotification } from "../utils/notifications.js";

const router = Router();
router.use(requireAuth, requireRole("operator"));

function asString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function validationError(field, message) {
  return new AppError(400, message, "VALIDATION_ERROR", { [field]: message });
}

function assertObjectId(id, label = "request identifier") {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, `The provided ${label} is invalid`, "INVALID_IDENTIFIER");
  }
  return new mongoose.Types.ObjectId(id);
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

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function operatorFilter(req) {
  return { "operator.operatorId": new mongoose.Types.ObjectId(req.user.id) };
}

async function loadAssignedRequestOrThrow(req) {
  const _id = assertObjectId(req.params.id);
  const request = await CollectionRequest.findOne({
    _id,
    ...operatorFilter(req),
  }).lean();
  if (!request) {
    throw new AppError(404, "Assigned collection request not found", "REQUEST_NOT_FOUND");
  }
  return request;
}

async function updateAssignedRequest(requestId, operatorId, expectedStatus, update) {
  const updated = await CollectionRequest.findOneAndUpdate(
    {
      _id: new mongoose.Types.ObjectId(requestId),
      "operator.operatorId": new mongoose.Types.ObjectId(operatorId),
      status: { $in: Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus] },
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
  "/overview",
  asyncHandler(async (req, res) => {
    const requests = await CollectionRequest.find(operatorFilter(req))
      .sort({ createdAt: -1, _id: -1 })
      .lean();

    const statusCounts = Object.fromEntries(REQUEST_STATUSES.map((s) => [s, 0]));
    let totalCollectedWeightKg = 0;
    let totalFinalValue = 0;

    for (const request of requests) {
      if (typeof request.status === "string") {
        statusCounts[request.status] = (statusCounts[request.status] ?? 0) + 1;
      }
      for (const item of request.items ?? []) {
        if (typeof item.actualWeightKg === "number" && Number.isFinite(item.actualWeightKg)) {
          totalCollectedWeightKg += item.actualWeightKg;
        }
      }
      if (["AWAITING_PAYMENT", "PAID", "COMPLETED"].includes(request.status) && Number.isFinite(request.finalTotal)) {
        totalFinalValue += request.finalTotal;
      }
    }

    const activeAssignments = requests.filter((r) =>
      ["APPROVED", "SCHEDULED", "COLLECTED", "AWAITING_PAYMENT", "PAID"].includes(r.status)
    ).length;

    res.json({
      success: true,
      data: {
        role: "operator",
        message: "Operator overview loaded",
        user: {
          id: req.user.id,
          name: req.user.name,
          email: req.user.email,
          phoneNumber: req.user.phoneNumber ?? null,
        },
        stats: {
          totalAssigned: requests.length,
          activeAssignments,
          scheduledPickups: statusCounts.SCHEDULED ?? 0,
          collectedRequests: statusCounts.COLLECTED ?? 0,
          awaitingPayment: statusCounts.AWAITING_PAYMENT ?? 0,
          completedCollections: statusCounts.COMPLETED ?? 0,
          totalCollectedWeightKg: roundMoney(totalCollectedWeightKg),
          totalFinalValue: roundMoney(totalFinalValue),
        },
        statusCounts,
        recentRequests: requests.slice(0, 5).map(serializeRequest),
        generatedAt: new Date().toISOString(),
      },
    });
  })
);

router.get(
  "/requests",
  asyncHandler(async (req, res) => {
    const { filter, sort } = buildRequestListQuery(req.query, [
      "requestNumber",
      "customer.name",
      "customer.email",
      "pickup.areaName",
    ]);
    Object.assign(filter, operatorFilter(req));
    const requests = await CollectionRequest.find(filter).sort(sort).lean();
    res.json({ success: true, data: requests.map(serializeRequest) });
  })
);

router.get(
  "/requests/:id",
  asyncHandler(async (req, res) => {
    const request = await loadAssignedRequestOrThrow(req);
    res.json({ success: true, data: serializeRequest(request) });
  })
);

router.patch(
  "/requests/:id/schedule",
  asyncHandler(async (req, res) => {
    const existing = await loadAssignedRequestOrThrow(req);
    if (existing.status !== "APPROVED") {
      throw new AppError(
        409,
        "Only approved requests can be scheduled.",
        "REQUEST_NOT_SCHEDULABLE",
        { status: existing.status }
      );
    }

    const scheduledDate = asString(req.body?.scheduledDate) || existing.pickup?.preferredDate || "";
    const scheduledTimeSlot = asString(req.body?.scheduledTimeSlot) || existing.pickup?.preferredTimeSlot || "";

    if (!isValidDateOnly(scheduledDate)) {
      throw validationError("scheduledDate", "Choose a valid pickup date (YYYY-MM-DD).");
    }
    if (scheduledDate < todayDateOnly()) {
      throw validationError("scheduledDate", "Scheduled pickup date cannot be in the past.");
    }
    if (!PICKUP_TIME_SLOTS.includes(scheduledTimeSlot)) {
      throw validationError("scheduledTimeSlot", "Choose one of the available pickup time slots.");
    }

    const now = new Date();
    const updated = await updateAssignedRequest(existing._id, req.user.id, "APPROVED", {
      $set: { status: "SCHEDULED", scheduledDate, scheduledTimeSlot },
      $push: {
        statusHistory: {
          status: "SCHEDULED",
          at: now,
          note: `Pickup scheduled for ${scheduledDate} (${scheduledTimeSlot})`.slice(0, 300),
        },
      },
    });

    await createNotification({
      userId: updated.customer.userId,
      role: "customer",
      type: "request.scheduled",
      title: "Pickup scheduled",
      message: `Your request ${updated.requestNumber} is scheduled for ${updated.scheduledDate} (${updated.scheduledTimeSlot}).`,
      requestId: updated._id,
      requestNumber: updated.requestNumber,
    });

    res.json({ success: true, data: serializeRequest(updated), message: "Pickup scheduled successfully." });
  })
);

router.patch(
  "/requests/:id/collect",
  asyncHandler(async (req, res) => {
    const existing = await loadAssignedRequestOrThrow(req);
    if (existing.status !== "SCHEDULED") {
      throw new AppError(
        409,
        "Only scheduled requests can be marked as collected.",
        "REQUEST_NOT_COLLECTABLE",
        { status: existing.status }
      );
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : null;
    if (!rawItems || rawItems.length === 0) {
      throw validationError("items", "Provide actual collected weights for each waste item.");
    }

    const byCategory = new Map();
    for (const raw of rawItems) {
      const categoryId = asString(raw?.categoryId);
      if (!mongoose.isValidObjectId(categoryId)) {
        throw validationError("items", "One or more item category IDs are invalid.");
      }
      const weight = Number(raw?.actualWeightKg);
      if (!Number.isFinite(weight) || weight < 0 || weight > 10000) {
        throw validationError("items", "Actual collected weight must be between 0 and 10000 kg.");
      }
      byCategory.set(categoryId, Math.round(weight * 100) / 100);
    }

    const existingItems = Array.isArray(existing.items) ? existing.items : [];
    if (byCategory.size !== existingItems.length || existingItems.some((it) => !byCategory.has(String(it.categoryId)))) {
      throw validationError("items", "Provide an actual weight for every item in this request.");
    }

    const items = existingItems.map((item) => ({
      ...item,
      actualWeightKg: byCategory.get(String(item.categoryId)),
    }));

    const collectionNotes = asString(req.body?.collectionNotes);
    if (collectionNotes.length > 500) {
      throw validationError("collectionNotes", "Collection notes cannot exceed 500 characters.");
    }

    const finalTotal = roundMoney(
      items.reduce((sum, item) => sum + (Number(item.actualWeightKg) || 0) * (Number(item.pricePerKg) || 0), 0)
    );

    const now = new Date();
    const updated = await updateAssignedRequest(existing._id, req.user.id, "SCHEDULED", {
      $set: {
        status: "COLLECTED",
        items,
        collectedAt: now,
        collectionNotes: collectionNotes || null,
        finalTotal,
      },
      $push: {
        statusHistory: {
          status: "COLLECTED",
          at: now,
          note: collectionNotes ? `Waste collected. ${collectionNotes}`.slice(0, 300) : "Waste collected and actual weights recorded",
        },
      },
    });

    res.json({ success: true, data: serializeRequest(updated), message: "Collection recorded successfully." });
  })
);

router.patch(
  "/requests/:id/awaiting-payment",
  asyncHandler(async (req, res) => {
    const existing = await loadAssignedRequestOrThrow(req);
    if (existing.status !== "COLLECTED") {
      throw new AppError(
        409,
        "Only collected requests can be marked as awaiting payment.",
        "REQUEST_NOT_READY_FOR_PAYMENT",
        { status: existing.status }
      );
    }

    const items = Array.isArray(existing.items) ? existing.items : [];
    const missingWeight = items.some((item) => typeof item.actualWeightKg !== "number" || !Number.isFinite(item.actualWeightKg));
    if (missingWeight) {
      throw new AppError(
        409,
        "Actual collected weights must be recorded before requesting payment.",
        "MISSING_ACTUAL_WEIGHTS"
      );
    }

    const finalTotal = roundMoney(
      items.reduce((sum, item) => sum + item.actualWeightKg * (Number(item.pricePerKg) || 0), 0)
    );
    const now = new Date();
    const updated = await updateAssignedRequest(existing._id, req.user.id, "COLLECTED", {
      $set: {
        status: "AWAITING_PAYMENT",
        finalTotal,
        paymentStatus: "UNPAID",
      },
      $push: {
        statusHistory: {
          status: "AWAITING_PAYMENT",
          at: now,
          note: `Final fee calculated: $${finalTotal.toFixed(2)}. Awaiting customer payment.`,
        },
      },
    });

    res.json({ success: true, data: serializeRequest(updated), message: "Request marked as awaiting payment." });
  })
);

router.patch(
  "/requests/:id/complete",
  asyncHandler(async (req, res) => {
    const existing = await loadAssignedRequestOrThrow(req);
    if (existing.status !== "PAID") {
      throw new AppError(
        409,
        "Only paid requests can be marked as completed.",
        "REQUEST_NOT_COMPLETABLE",
        { status: existing.status }
      );
    }

    const raw = req.body?.recyclingSummary;
    let recyclingSummary = null;
    if (typeof raw === "string") {
      const text = raw.trim();
      if (text.length < 3 || text.length > 1000) {
        throw validationError("recyclingSummary", "Recycling summary must be between 3 and 1000 characters.");
      }
      recyclingSummary = { notes: text, completedAt: new Date().toISOString() };
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const notes = asString(raw.notes);
      if (notes.length < 3 || notes.length > 1000) {
        throw validationError("recyclingSummary", "Recycling summary notes must be between 3 and 1000 characters.");
      }
      recyclingSummary = {
        notes,
        recycledWeightKg:
          typeof raw.recycledWeightKg === "number" && Number.isFinite(raw.recycledWeightKg) && raw.recycledWeightKg >= 0
            ? Math.round(raw.recycledWeightKg * 100) / 100
            : undefined,
        method: asString(raw.method).slice(0, 120) || undefined,
        completedAt: new Date().toISOString(),
      };
    } else {
      throw validationError("recyclingSummary", "Provide a recycling summary before completing this request.");
    }

    const now = new Date();
    const updated = await updateAssignedRequest(existing._id, req.user.id, "PAID", {
      $set: { status: "COMPLETED", recyclingSummary },
      $push: {
        statusHistory: {
          status: "COMPLETED",
          at: now,
          note: "Recycling recorded and request completed",
        },
      },
    });

    res.json({ success: true, data: serializeRequest(updated), message: "Request marked as completed." });
  })
);

export default router;
