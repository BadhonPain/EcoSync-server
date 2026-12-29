import { AppError } from "./AppError.js";

export const REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
];

export const CANCELLABLE_REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
];

export const REJECTABLE_REQUEST_STATUSES = [
  "REQUESTED",
  "APPROVED",
  "SCHEDULED",
];

export const REASSIGNABLE_REQUEST_STATUSES = ["APPROVED", "SCHEDULED"];

export const PAYMENT_STATUSES = ["UNPAID", "PENDING", "PAID", "FAILED", "REFUNDED"];

export const PICKUP_TIME_SLOTS = [
  "08:00 - 10:00",
  "10:00 - 12:00",
  "14:00 - 16:00",
  "16:00 - 18:00",
];

export const MAX_REQUEST_ITEMS = 20;

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function serializeRequest(request) {
  const source =
    typeof request?.toObject === "function" ? request.toObject() : request;

  return {
    id: String(source._id),
    requestNumber: source.requestNumber,
    customer: {
      userId: String(source.customer?.userId ?? ""),
      name: source.customer?.name ?? "",
      email: source.customer?.email ?? "",
      phoneNumber: source.customer?.phoneNumber ?? null,
    },
    items: (source.items ?? []).map((item) => ({
      categoryId: String(item.categoryId),
      name: item.name,
      image: item.image,
      pricePerKg: item.pricePerKg,
      estimatedWeightKg: item.estimatedWeightKg,
      description: item.description ?? "",
      imageUrl: item.imageUrl ?? null,
      actualWeightKg:
        item.actualWeightKg === undefined ? null : item.actualWeightKg,
    })),
    pickup: {
      address: source.pickup?.address ?? "",
      areaId: String(source.pickup?.areaId ?? ""),
      areaName: source.pickup?.areaName ?? "",
      city: source.pickup?.city ?? "",
      preferredDate: source.pickup?.preferredDate ?? "",
      preferredTimeSlot: source.pickup?.preferredTimeSlot ?? "",
      instructions: source.pickup?.instructions ?? "",
    },
    estimatedTotal: source.estimatedTotal ?? 0,
    finalTotal: source.finalTotal ?? null,
    status: source.status,
    paymentStatus: source.paymentStatus,
    scheduledDate: source.scheduledDate ?? null,
    scheduledTimeSlot: source.scheduledTimeSlot ?? null,
    operator: source.operator?.operatorId
      ? {
          operatorId: String(source.operator.operatorId),
          name: source.operator.name ?? "",
          email: source.operator.email ?? "",
          phoneNumber: source.operator.phoneNumber ?? null,
          assignedAt: toIso(source.operator.assignedAt),
        }
      : null,
    statusHistory: (source.statusHistory ?? []).map((entry) => ({
      status: entry.status,
      at: toIso(entry.at),
      note: entry.note ?? null,
    })),
    cancelledAt: toIso(source.cancelledAt),
    cancellationReason: source.cancellationReason ?? null,
    rejectedAt: toIso(source.rejectedAt),
    rejectionReason: source.rejectionReason ?? null,
    collectedAt: toIso(source.collectedAt),
    collectionNotes: source.collectionNotes ?? null,
    recyclingSummary: source.recyclingSummary ?? null,
    createdAt: toIso(source.createdAt),
    updatedAt: toIso(source.updatedAt),
  };
}

export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Parses search/filter/sort query params shared by customer and admin lists.
 * `searchFields` decides what a free-text search matches.
 */
export function buildRequestListQuery(query, searchFields) {
  const filter = {};

  const status =
    typeof query.status === "string" ? query.status.trim().toUpperCase() : "";
  if (status && status !== "ALL") {
    if (!REQUEST_STATUSES.includes(status)) {
      throw new AppError(400, "Unknown request status filter", "VALIDATION_ERROR", {
        status: `Status must be one of: ${REQUEST_STATUSES.join(", ")}`,
      });
    }
    filter.status = status;
  }

  const paymentStatus =
    typeof query.paymentStatus === "string"
      ? query.paymentStatus.trim().toUpperCase()
      : "";
  if (paymentStatus && paymentStatus !== "ALL") {
    if (!PAYMENT_STATUSES.includes(paymentStatus)) {
      throw new AppError(
        400,
        "Unknown payment status filter",
        "VALIDATION_ERROR",
        { paymentStatus: `Payment status must be one of: ${PAYMENT_STATUSES.join(", ")}` }
      );
    }
    filter.paymentStatus = paymentStatus;
  }

  const search =
    typeof query.search === "string" ? query.search.trim().slice(0, 80) : "";
  if (search) {
    const pattern = new RegExp(escapeRegex(search), "i");
    filter.$or = searchFields.map((field) => ({ [field]: pattern }));
  }

  const sort =
    query.sort === "oldest"
      ? { createdAt: 1, _id: 1 }
      : { createdAt: -1, _id: -1 };

  return { filter, sort };
}
