import { Router } from "express";
import mongoose from "mongoose";
import { getDb } from "../db/mongo.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";
import { hashPassword } from "../utils/password.js";
import { escapeRegex, serializeRequest } from "../utils/requests.js";

const router = Router();

router.use(requireAuth, requireRole("admin"));

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9\s\-()]{7,20}$/;

const OPERATOR_ROLE = "operator";
const OPERATOR_DEACTIVATED_REASON =
  "This operator account has been deactivated by an administrator.";
const OPERATOR_DELETED_DEACTIVATED_REASON =
  "This operator has existing collection records and was deactivated instead of deleted.";

// Requests that still expect the operator to act (from approval through payment
// and recycling completion).
const ACTIVE_ASSIGNMENT_STATUSES = [
  "APPROVED",
  "SCHEDULED",
  "COLLECTED",
  "AWAITING_PAYMENT",
  "PAID",
];

// Requests that carry a final fee once collection has been recorded.
const FINAL_VALUE_STATUSES = ["AWAITING_PAYMENT", "PAID", "COMPLETED"];

const OPERATOR_SORTS = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  name: { name: 1, email: 1, _id: 1 },
  email: { email: 1, _id: 1 },
};

function asString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isProvided(body, key) {
  return Object.prototype.hasOwnProperty.call(body ?? {}, key);
}

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function validationError(field, message) {
  return new AppError(400, message, "VALIDATION_ERROR", { [field]: message });
}

function assertObjectId(id, label = "operator identifier") {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(
      400,
      `The provided ${label} is invalid`,
      "INVALID_IDENTIFIER"
    );
  }
  return new mongoose.Types.ObjectId(id);
}

function normalizeEmail(value) {
  return asString(value).toLowerCase();
}

function parseName(value) {
  const name = asString(value);
  if (name.length < 2 || name.length > 80) {
    throw validationError("name", "Full name must be 2 to 80 characters");
  }
  return name;
}

function parseEmail(value) {
  const email = normalizeEmail(value);
  if (email.length === 0 || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw validationError("email", "Enter a valid email address");
  }
  return email;
}

function parsePhone(value) {
  const phoneNumber = asString(value);
  if (!phoneNumber) {
    throw validationError("phoneNumber", "Phone number is required");
  }
  if (!PHONE_PATTERN.test(phoneNumber)) {
    throw validationError(
      "phoneNumber",
      "Enter a valid phone number (7 to 20 digits, may include +, spaces, hyphens or parentheses)"
    );
  }
  return phoneNumber;
}

function parsePassword(value, label = "Password") {
  if (typeof value !== "string") {
    throw validationError("password", `${label} is required`);
  }
  if (value.length < 6) {
    throw validationError("password", "Password must be at least 6 characters");
  }
  if (value.length > 72) {
    throw validationError("password", "Password is too long");
  }
  return value;
}

function parseActive(value) {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  throw validationError("active", "Active status must be true or false");
}

function emptyStats() {
  return {
    totalAssigned: 0,
    activeAssignments: 0,
    completedCollections: 0,
    totalCollectedWeightKg: 0,
    totalFinalValue: 0,
  };
}

function serializeOperator(user, stats = emptyStats()) {
  const normalizedStats = {
    totalAssigned: stats.totalAssigned ?? 0,
    activeAssignments: stats.activeAssignments ?? 0,
    completedCollections: stats.completedCollections ?? 0,
    totalCollectedWeightKg: round2(stats.totalCollectedWeightKg ?? 0),
    totalFinalValue: round2(stats.totalFinalValue ?? 0),
  };
  const hasCollectionRecords = normalizedStats.totalAssigned > 0;

  return {
    id: String(user._id),
    name: user.name ?? "",
    email: user.email ?? "",
    phoneNumber: user.phoneNumber ?? null,
    role: OPERATOR_ROLE,
    active: !user.banned,
    banned: Boolean(user.banned),
    banReason: user.banReason ?? null,
    stats: normalizedStats,
    hasCollectionRecords,
    canDelete: !hasCollectionRecords,
    createdAt: toIso(user.createdAt),
    updatedAt: toIso(user.updatedAt),
  };
}

/**
 * Aggregates assignment and collection statistics for the given operator ids
 * in a single aggregation pipeline. Operators without requests get zeroed stats.
 */
async function loadOperatorStats(ids) {
  const statsById = new Map();
  for (const id of ids) {
    statsById.set(String(id), emptyStats());
  }
  if (ids.length === 0) return statsById;

  const rows = await CollectionRequest.aggregate([
    { $match: { "operator.operatorId": { $in: ids } } },
    {
      $group: {
        _id: "$operator.operatorId",
        totalAssigned: { $sum: 1 },
        activeAssignments: {
          $sum: {
            $cond: [{ $in: ["$status", ACTIVE_ASSIGNMENT_STATUSES] }, 1, 0],
          },
        },
        completedCollections: {
          $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
        },
        totalCollectedWeightKg: {
          $sum: {
            $reduce: {
              input: { $ifNull: ["$items", []] },
              initialValue: 0,
              in: {
                $add: [
                  "$$value",
                  {
                    $cond: [
                      { $isNumber: "$$this.actualWeightKg" },
                      "$$this.actualWeightKg",
                      0,
                    ],
                  },
                ],
              },
            },
          },
        },
        totalFinalValue: {
          $sum: {
            $cond: [
              { $in: ["$status", FINAL_VALUE_STATUSES] },
              { $ifNull: ["$finalTotal", 0] },
              0,
            ],
          },
        },
      },
    },
  ]);

  for (const row of rows) {
    const key = String(row._id);
    statsById.set(key, {
      totalAssigned: row.totalAssigned ?? 0,
      activeAssignments: row.activeAssignments ?? 0,
      completedCollections: row.completedCollections ?? 0,
      totalCollectedWeightKg: row.totalCollectedWeightKg ?? 0,
      totalFinalValue: row.totalFinalValue ?? 0,
    });
  }

  return statsById;
}

function usersCollection() {
  return getDb().collection("user");
}

function accountsCollection() {
  return getDb().collection("account");
}

function sessionsCollection() {
  return getDb().collection("session");
}

async function findOperatorOrThrow(id) {
  const operatorId = assertObjectId(id);
  const operator = await usersCollection().findOne({
    _id: operatorId,
    role: OPERATOR_ROLE,
  });
  if (!operator) {
    throw new AppError(404, "Operator not found", "OPERATOR_NOT_FOUND");
  }
  return operator;
}

function buildOperatorListQuery(query) {
  const filter = { role: OPERATOR_ROLE };

  if (isProvided(query, "status")) {
    const status = asString(query.status).toLowerCase();
    if (status && status !== "all") {
      if (status === "active") {
        filter.banned = { $ne: true };
      } else if (status === "inactive" || status === "deactivated") {
        filter.banned = true;
      } else {
        throw validationError(
          "status",
          "Status filter must be one of: all, active, inactive"
        );
      }
    }
  }

  const search =
    typeof query.search === "string" ? query.search.trim().slice(0, 80) : "";
  if (search) {
    const pattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [
      { name: pattern },
      { email: pattern },
      { phoneNumber: pattern },
    ];
  }

  const sortKey =
    typeof query.sort === "string" && query.sort.trim()
      ? query.sort.trim().toLowerCase()
      : "newest";
  if (!Object.hasOwn(OPERATOR_SORTS, sortKey)) {
    throw validationError(
      "sort",
      `Sort must be one of: ${Object.keys(OPERATOR_SORTS).join(", ")}`
    );
  }
  const sort = OPERATOR_SORTS[sortKey];

  return { filter, sort };
}

/* -------------------------------- Operators ------------------------------- */

router.get(
  "/operators",
  asyncHandler(async (req, res) => {
    const { filter, sort } = buildOperatorListQuery(req.query ?? {});
    const wantsPage = req.query?.page !== undefined || req.query?.limit !== undefined;
    if (!wantsPage) {
      const operators = await usersCollection().find(filter).sort(sort).toArray();
      const statsById = await loadOperatorStats(operators.map((operator) => operator._id));
      return res.json({
        success: true,
        data: operators.map((operator) =>
          serializeOperator(operator, statsById.get(String(operator._id)))
        ),
      });
    }

    const page = Math.max(Number(req.query?.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query?.limit) || 10, 1), 50);
    const skip = (page - 1) * limit;
    const [total, operators] = await Promise.all([
      usersCollection().countDocuments(filter),
      usersCollection().find(filter).sort(sort).skip(skip).limit(limit).toArray(),
    ]);
    const statsById = await loadOperatorStats(operators.map((operator) => operator._id));

    res.json({
      success: true,
      data: operators.map((operator) =>
        serializeOperator(operator, statsById.get(String(operator._id)))
      ),
      meta: { page, limit, total, totalPages: Math.max(Math.ceil(total / limit), 1) },
    });
  })
);

router.get(
  "/operators/:id",
  asyncHandler(async (req, res) => {
    const operator = await findOperatorOrThrow(req.params.id);
    const [statsById, assignedRequests] = await Promise.all([
      loadOperatorStats([operator._id]),
      CollectionRequest.find({ "operator.operatorId": operator._id })
        .sort({ createdAt: -1, _id: -1 })
        .lean(),
    ]);

    res.json({
      success: true,
      data: {
        ...serializeOperator(operator, statsById.get(String(operator._id))),
        assignedRequests: assignedRequests.map(serializeRequest),
      },
    });
  })
);

router.post(
  "/operators",
  asyncHandler(async (req, res) => {
    const input = req.body ?? {};

    const name = parseName(input.name);
    const email = parseEmail(input.email);
    const phoneNumber = parsePhone(input.phoneNumber);
    const password = parsePassword(input.password, "Temporary password");

    const existing = await usersCollection().findOne({ email });
    if (existing) {
      throw new AppError(
        409,
        "An account with this email already exists",
        "EMAIL_IN_USE",
        { email: "This email address is already registered" }
      );
    }

    const userId = new mongoose.Types.ObjectId();
    const now = new Date();
    const userDoc = {
      _id: userId,
      name,
      email,
      emailVerified: false,
      role: OPERATOR_ROLE,
      banned: false,
      phoneNumber,
      createdAt: now,
      updatedAt: now,
    };
    const passwordHash = await hashPassword(password);

    await usersCollection().insertOne(userDoc);
    try {
      await accountsCollection().insertOne({
        _id: new mongoose.Types.ObjectId(),
        accountId: String(userId),
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      await usersCollection().deleteOne({ _id: userId });
      throw error;
    }

    res.status(201).json({
      success: true,
      data: serializeOperator(userDoc),
      message: "Operator account created successfully.",
    });
  })
);

router.patch(
  "/operators/:id",
  asyncHandler(async (req, res) => {
    const operator = await findOperatorOrThrow(req.params.id);
    const input = req.body ?? {};

    if (isProvided(input, "role") && input.role !== OPERATOR_ROLE) {
      throw validationError("role", "Operator role cannot be changed");
    }

    const update = {};
    let password = null;
    let active = null;

    if (isProvided(input, "name")) {
      update.name = parseName(input.name);
    }
    if (isProvided(input, "email")) {
      const email = parseEmail(input.email);
      if (email !== operator.email) {
        const duplicate = await usersCollection().findOne({
          email,
          _id: { $ne: operator._id },
        });
        if (duplicate) {
          throw new AppError(
            409,
            "An account with this email already exists",
            "EMAIL_IN_USE",
            { email: "This email address is already registered" }
          );
        }
        update.email = email;
        update.emailVerified = false;
      }
    }
    if (isProvided(input, "phoneNumber")) {
      update.phoneNumber = parsePhone(input.phoneNumber);
    }
    if (isProvided(input, "password")) {
      password = parsePassword(input.password, "New password");
    }
    if (isProvided(input, "active")) {
      active = parseActive(input.active);
    }

    if (
      Object.keys(update).length === 0 &&
      password === null &&
      active === null
    ) {
      throw new AppError(
        400,
        "No valid fields were provided",
        "VALIDATION_ERROR"
      );
    }

    const now = new Date();
    if (active === false) {
      update.banned = true;
      update.banReason = OPERATOR_DEACTIVATED_REASON;
    } else if (active === true) {
      update.banned = false;
      update.banReason = null;
    }
    if (Object.keys(update).length > 0) {
      update.updatedAt = now;
      await usersCollection().updateOne(
        { _id: operator._id },
        { $set: update }
      );
    }

    const revokeSessions = active === false || password !== null;
    if (password !== null) {
      const passwordHash = await hashPassword(password);
      const result = await accountsCollection().updateOne(
        { userId: operator._id, providerId: "credential" },
        {
          $set: { password: passwordHash, updatedAt: now },
          $setOnInsert: {
            accountId: String(operator._id),
            createdAt: now,
          },
        },
        { upsert: true }
      );
      if (!result.acknowledged) {
        throw new AppError(
          500,
          "Could not update the operator password",
          "PASSWORD_UPDATE_FAILED"
        );
      }
    }
    if (revokeSessions) {
      await sessionsCollection().deleteMany({ userId: operator._id });
    }

    const updated = await usersCollection().findOne({ _id: operator._id });
    const statsById = await loadOperatorStats([operator._id]);

    res.json({
      success: true,
      data: serializeOperator(updated, statsById.get(String(operator._id))),
      message: "Operator updated successfully.",
    });
  })
);

router.delete(
  "/operators/:id",
  asyncHandler(async (req, res) => {
    const operator = await findOperatorOrThrow(req.params.id);

    const hasCollectionRecords = await CollectionRequest.exists({
      "operator.operatorId": operator._id,
    });

    if (hasCollectionRecords) {
      const updated = await usersCollection().findOneAndUpdate(
        { _id: operator._id },
        {
          $set: {
            banned: true,
            banReason: OPERATOR_DELETED_DEACTIVATED_REASON,
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" }
      );
      await sessionsCollection().deleteMany({ userId: operator._id });
      const statsById = await loadOperatorStats([operator._id]);
      const deactivated = updated ?? { ...operator, banned: true };

      return res.json({
        success: true,
        data: {
          action: "deactivated",
          operator: serializeOperator(
            deactivated,
            statsById.get(String(operator._id))
          ),
        },
        message:
          "This operator has existing collection records, so the account was deactivated instead of deleted.",
      });
    }

    await Promise.all([
      sessionsCollection().deleteMany({ userId: operator._id }),
      accountsCollection().deleteMany({ userId: operator._id }),
    ]);
    await usersCollection().deleteOne({ _id: operator._id });

    return res.json({
      success: true,
      data: { action: "deleted", id: String(operator._id) },
      message: "Operator account deleted successfully.",
    });
  })
);

export default router;
