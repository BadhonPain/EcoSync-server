import { Router } from "express";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { asyncHandler } from "../utils/AppError.js";

const router = Router();
router.use(requireAuth, requireRole("admin"));

const MS_DAY = 24 * 60 * 60 * 1000;

function startOfDay(d) { const x = new Date(d); x.setHours(0,0,0,0); return x; }
function endOfDay(d) { const x = new Date(d); x.setHours(23,59,59,999); return x; }

function parseRange(query) {
  const preset = typeof query.preset === "string" ? query.preset : "30d";
  const now = new Date();
  let from;
  let to = endOfDay(now);
  const fromQ = typeof query.from === "string" && query.from ? new Date(query.from) : null;
  const toQ = typeof query.to === "string" && query.to ? new Date(query.to) : null;

  if (fromQ && !Number.isNaN(fromQ.getTime()) && toQ && !Number.isNaN(toQ.getTime())) {
    from = startOfDay(fromQ);
    to = endOfDay(toQ);
  } else {
    switch (preset) {
      case "7d": from = startOfDay(new Date(now.getTime() - 6 * MS_DAY)); break;
      case "90d": from = startOfDay(new Date(now.getTime() - 89 * MS_DAY)); break;
      case "12m": from = startOfDay(new Date(now.getFullYear(), now.getMonth() - 11, 1)); break;
      case "365d": from = startOfDay(new Date(now.getTime() - 364 * MS_DAY)); break;
      case "30d":
      default: from = startOfDay(new Date(now.getTime() - 29 * MS_DAY)); break;
    }
  }
  if (from > to) { const t = from; from = startOfDay(to); to = endOfDay(t); }
  return { from, to, preset };
}

function bucketKey(date, granularity) {
  const d = new Date(date);
  if (granularity === "month") return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  if (granularity === "week") {
    const day = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dow = day.getUTCDay() || 7;
    day.setUTCDate(day.getUTCDate() + 4 - dow);
    const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
    const week = Math.ceil((((day - yearStart) / MS_DAY) + 1) / 7);
    return `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function labelForKey(key, granularity) {
  if (granularity === "month") {
    const [y,m] = key.split("-").map(Number);
    return new Date(y, m-1, 1).toLocaleString("en-US", { month: "short", year: "2-digit" });
  }
  if (granularity === "week") return key;
  const [y,m,d] = key.split("-").map(Number);
  return new Date(y, m-1, d).toLocaleString("en-US", { month: "short", day: "numeric" });
}

function enumerateBuckets(from, to, granularity) {
  const keys = [];
  const cursor = new Date(from);
  if (granularity === "month") cursor.setDate(1);
  while (cursor <= to) {
    const key = bucketKey(cursor, granularity);
    if (!keys.includes(key)) keys.push(key);
    if (granularity === "month") cursor.setMonth(cursor.getMonth() + 1);
    else if (granularity === "week") cursor.setDate(cursor.getDate() + 7);
    else cursor.setDate(cursor.getDate() + 1);
    if (keys.length > 400) break;
  }
  // ensure last bucket included
  const last = bucketKey(to, granularity);
  if (!keys.includes(last)) keys.push(last);
  return keys;
}

function pickGranularity(query, from, to) {
  const g = typeof query.granularity === "string" ? query.granularity : "";
  if (["day","week","month"].includes(g)) return g;
  const days = (to - from) / MS_DAY;
  if (days > 120) return "month";
  if (days > 45) return "week";
  return "day";
}

router.get(
  "/analytics",
  asyncHandler(async (req, res) => {
    const { from, to, preset } = parseRange(req.query || {});
    const granularity = pickGranularity(req.query || {}, from, to);
    const createdMatch = { createdAt: { $gte: from, $lte: to } };

    const [
      totalsAgg,
      statusAgg,
      categoryAgg,
      trendAgg,
    ] = await Promise.all([
      CollectionRequest.aggregate([
        { $facet: {
          overall: [
            { $group: {
              _id: null,
              totalRequests: { $sum: 1 },
              pendingRequests: { $sum: { $cond: [{ $eq: ["$status", "REQUESTED"] }, 1, 0] } },
              approvedRequests: { $sum: { $cond: [{ $in: ["$status", ["APPROVED","SCHEDULED"]] }, 1, 0] } },
              completedCollections: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
              collectedCollections: { $sum: { $cond: [{ $in: ["$status", ["COLLECTED","AWAITING_PAYMENT","PAID","COMPLETED"]] }, 1, 0] } },
              cancelledRequests: { $sum: { $cond: [{ $eq: ["$status", "CANCELLED"] }, 1, 0] } },
              rejectedRequests: { $sum: { $cond: [{ $eq: ["$status", "REJECTED"] }, 1, 0] } },
              paidRevenue: { $sum: { $cond: [{ $eq: ["$paymentStatus", "PAID"] }, { $ifNull: ["$finalTotal", 0] }, 0] } },
            } }
          ],
          inRange: [
            { $match: createdMatch },
            { $group: {
              _id: null,
              requestsInRange: { $sum: 1 },
              completedInRange: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] } },
              collectedInRange: { $sum: { $cond: [{ $in: ["$status", ["COLLECTED","AWAITING_PAYMENT","PAID","COMPLETED"]] }, 1, 0] } },
              pendingInRange: { $sum: { $cond: [{ $eq: ["$status", "REQUESTED"] }, 1, 0] } },
              paidRevenueInRange: { $sum: { $cond: [{ $eq: ["$paymentStatus", "PAID"] }, { $ifNull: ["$finalTotal", 0] }, 0] } },
            } }
          ],
          weights: [
            { $match: createdMatch },
            { $unwind: "$items" },
            { $match: { "items.actualWeightKg": { $type: "number" } } },
            { $group: {
              _id: null,
              totalCollectedKg: { $sum: "$items.actualWeightKg" },
              totalRecycledKg: { $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, "$items.actualWeightKg", 0] } },
              totalEstimatedKg: { $sum: { $ifNull: ["$items.estimatedWeightKg", 0] } },
            } }
          ]
        } }
      ]),
      CollectionRequest.aggregate([
        { $match: createdMatch },
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      CollectionRequest.aggregate([
        { $match: createdMatch },
        { $unwind: "$items" },
        { $group: {
          _id: { categoryId: "$items.categoryId", name: "$items.name" },
          requests: { $addToSet: "$_id" },
          estimatedKg: { $sum: { $ifNull: ["$items.estimatedWeightKg", 0] } },
          actualKg: { $sum: { $cond: [{ $eq: [{ $type: "$items.actualWeightKg" }, "double"] }, "$items.actualWeightKg", { $cond: [{ $eq: [{ $type: "$items.actualWeightKg" }, "int"] }, "$items.actualWeightKg", 0] }] } },
          recycledKg: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "COMPLETED"] }, { $in: [{ $type: "$items.actualWeightKg" }, ["double","int"]] }] }, "$items.actualWeightKg", 0] } },
        } },
        { $project: { _id: 0, categoryId: { $toString: "$_id.categoryId" }, name: "$_id.name", requestCount: { $size: "$requests" }, estimatedKg: 1, actualKg: 1, recycledKg: 1 } },
        { $sort: { actualKg: -1, estimatedKg: -1, name: 1 } }
      ]),
      CollectionRequest.aggregate([
        { $match: createdMatch },
        { $project: {
          createdAt: 1,
          status: 1,
          items: 1,
        } },
        { $unwind: { path: "$items", preserveNullAndEmptyArrays: true } },
        { $group: {
          _id: {
            y: { $year: "$createdAt" },
            m: { $month: "$createdAt" },
            d: { $dayOfMonth: "$createdAt" },
          },
          requestIds: { $addToSet: "$_id" },
          collectedKg: { $sum: { $cond: [{ $in: [{ $type: "$items.actualWeightKg" }, ["double","int"]] }, "$items.actualWeightKg", 0] } },
          recycledKg: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "COMPLETED"] }, { $in: [{ $type: "$items.actualWeightKg" }, ["double","int"]] }] }, "$items.actualWeightKg", 0] } },
          completedCount: { $addToSet: { $cond: [{ $eq: ["$status", "COMPLETED"] }, "$_id", null] } },
        } },
        { $sort: { "_id.y": 1, "_id.m": 1, "_id.d": 1 } }
      ]),
    ]);

    const overall = totalsAgg?.[0]?.overall?.[0] || {};
    const weights = totalsAgg?.[0]?.weights?.[0] || {};
    const inRange = totalsAgg?.[0]?.inRange?.[0] || {};

    const totalCollectedKg = Number((weights.totalCollectedKg || 0).toFixed(2));
    const totalRecycledKg = Number((weights.totalRecycledKg || 0).toFixed(2));
    const recyclingRate = totalCollectedKg > 0 ? Number(((totalRecycledKg / totalCollectedKg) * 100).toFixed(1)) : 0;

    // Build trend buckets
    const bucketMap = new Map();
    for (const row of trendAgg) {
      const date = new Date(row._id.y, row._id.m - 1, row._id.d);
      const key = bucketKey(date, granularity);
      const prev = bucketMap.get(key) || { key, requests: 0, collectedKg: 0, recycledKg: 0, completed: 0 };
      prev.requests += (row.requestIds || []).length;
      prev.collectedKg += row.collectedKg || 0;
      prev.recycledKg += row.recycledKg || 0;
      prev.completed += (row.completedCount || []).filter(Boolean).length;
      bucketMap.set(key, prev);
    }
    const keys = enumerateBuckets(from, to, granularity);
    const trend = keys.map((key) => {
      const v = bucketMap.get(key) || { requests: 0, collectedKg: 0, recycledKg: 0, completed: 0 };
      return {
        key,
        label: labelForKey(key, granularity),
        requests: v.requests,
        collectedKg: Number(v.collectedKg.toFixed(2)),
        recycledKg: Number(v.recycledKg.toFixed(2)),
        completed: v.completed,
      };
    });

    const byCategory = categoryAgg.map((c) => ({
      categoryId: c.categoryId,
      name: c.name,
      requestCount: c.requestCount,
      estimatedKg: Number((c.estimatedKg || 0).toFixed(2)),
      actualKg: Number((c.actualKg || 0).toFixed(2)),
      recycledKg: Number((c.recycledKg || 0).toFixed(2)),
    }));

    const byStatus = statusAgg.map((s) => ({ status: s._id, count: s.count }));

    res.json({
      success: true,
      data: {
        range: { from: from.toISOString(), to: to.toISOString(), preset, granularity },
        kpis: {
          totalRequests: overall.totalRequests || 0,
          pendingRequests: overall.pendingRequests || 0,
          approvedRequests: overall.approvedRequests || 0,
          collectedCollections: inRange.collectedInRange || 0,
          completedCollections: inRange.completedInRange || 0,
          cancelledRequests: overall.cancelledRequests || 0,
          rejectedRequests: overall.rejectedRequests || 0,
          paidRevenue: Number((overall.paidRevenue || 0).toFixed(2)),
          paidRevenueInRange: Number((inRange.paidRevenueInRange || 0).toFixed(2)),
          totalCollectedKg,
          totalRecycledKg,
          totalEstimatedKg: Number((weights.totalEstimatedKg || 0).toFixed(2)),
          recyclingRate,
          requestsInRange: inRange.requestsInRange || 0,
        },
        trend,
        byCategory,
        byStatus,
      },
    });
  })
);

export default router;
