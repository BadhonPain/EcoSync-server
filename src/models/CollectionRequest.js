import mongoose from "mongoose";
import {
  PAYMENT_STATUSES,
  PICKUP_TIME_SLOTS,
  REQUEST_STATUSES,
} from "../utils/requests.js";

const requestItemSchema = new mongoose.Schema(
  {
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      required: [true, "Category reference is required"],
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    image: {
      type: String,
      required: true,
      trim: true,
    },
    pricePerKg: {
      type: Number,
      required: true,
      min: [0, "Saved price per kg cannot be negative"],
    },
    estimatedWeightKg: {
      type: Number,
      required: true,
      min: [0.01, "Estimated weight must be greater than zero"],
    },
    description: {
      type: String,
      trim: true,
      default: "",
      maxlength: [300, "Item description cannot exceed 300 characters"],
    },
    imageUrl: {
      type: String,
      trim: true,
      default: null,
      maxlength: [2000, "Image URL cannot exceed 2000 characters"],
    },
    actualWeightKg: {
      type: Number,
      default: null,
      min: [0, "Actual weight cannot be negative"],
    },
  },
  { _id: false }
);

const pickupSchema = new mongoose.Schema(
  {
    address: {
      type: String,
      required: [true, "Pickup address is required"],
      trim: true,
      maxlength: [300, "Pickup address cannot exceed 300 characters"],
    },
    areaId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    areaName: {
      type: String,
      required: true,
      trim: true,
    },
    city: {
      type: String,
      required: true,
      trim: true,
    },
    preferredDate: {
      type: String,
      required: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, "Preferred date must use YYYY-MM-DD"],
    },
    preferredTimeSlot: {
      type: String,
      required: true,
      enum: PICKUP_TIME_SLOTS,
    },
    instructions: {
      type: String,
      trim: true,
      default: "",
      maxlength: [1000, "Additional instructions cannot exceed 1000 characters"],
    },
  },
  { _id: false }
);

const statusHistorySchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: REQUEST_STATUSES,
      required: true,
    },
    at: {
      type: Date,
      default: Date.now,
    },
    note: {
      type: String,
      trim: true,
      default: null,
      maxlength: [300, "Status note cannot exceed 300 characters"],
    },
  },
  { _id: false }
);

const operatorAssignmentSchema = new mongoose.Schema(
  {
    operatorId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    name: { type: String, trim: true, default: "" },
    email: { type: String, trim: true, default: "" },
    phoneNumber: { type: String, trim: true, default: null },
    assignedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const collectionRequestSchema = new mongoose.Schema(
  {
    requestNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      unique: true,
    },
    customer: {
      userId: {
        type: mongoose.Schema.Types.ObjectId,
        required: true,
        index: true,
      },
      name: { type: String, required: true, trim: true },
      email: { type: String, required: true, trim: true },
      phoneNumber: { type: String, trim: true, default: null },
    },
    items: {
      type: [requestItemSchema],
      validate: {
        validator: (items) => Array.isArray(items) && items.length > 0,
        message: "At least one waste category is required",
      },
    },
    pickup: {
      type: pickupSchema,
      required: true,
    },
    estimatedTotal: {
      type: Number,
      required: true,
      min: [0, "Estimated fee cannot be negative"],
    },
    finalTotal: {
      type: Number,
      default: null,
      min: [0, "Final fee cannot be negative"],
    },
    status: {
      type: String,
      enum: REQUEST_STATUSES,
      default: "REQUESTED",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "UNPAID",
      index: true,
    },
    scheduledDate: {
      type: String,
      default: null,
    },
    scheduledTimeSlot: {
      type: String,
      default: null,
    },
    operator: {
      type: operatorAssignmentSchema,
      default: null,
    },
    collectedAt: {
      type: Date,
      default: null,
    },
    collectionNotes: {
      type: String,
      trim: true,
      default: null,
      maxlength: [500, "Collection notes cannot exceed 500 characters"],
    },
    recyclingSummary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    statusHistory: {
      type: [statusHistorySchema],
      default: [],
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancellationReason: {
      type: String,
      trim: true,
      default: null,
      maxlength: [300, "Cancellation reason cannot exceed 300 characters"],
    },
    rejectedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      trim: true,
      default: null,
      maxlength: [300, "Rejection reason cannot exceed 300 characters"],
    },
  },
  {
    timestamps: true,
    collection: "collectionrequests",
  }
);

collectionRequestSchema.index({ "customer.userId": 1, createdAt: -1 });
collectionRequestSchema.index({ status: 1, createdAt: -1 });

export const CollectionRequest =
  mongoose.models.CollectionRequest ??
  mongoose.model("CollectionRequest", collectionRequestSchema);
