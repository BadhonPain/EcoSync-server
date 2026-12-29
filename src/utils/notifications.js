import { Notification } from "../models/Notification.js";

export async function createNotification(input) {
  try {
    return await Notification.create({
      userId: input.userId,
      role: input.role,
      type: input.type,
      title: input.title,
      message: input.message,
      requestId: input.requestId ?? null,
      requestNumber: input.requestNumber ?? null,
      meta: input.meta ?? null,
    });
  } catch (error) {
    // Notifications should not break the primary workflow.
    console.error("Failed to create notification", error);
    return null;
  }
}

export function serializeNotification(doc) {
  const n = typeof doc?.toObject === "function" ? doc.toObject() : doc;
  return {
    id: String(n._id),
    userId: String(n.userId),
    role: n.role,
    type: n.type,
    title: n.title,
    message: n.message,
    requestId: n.requestId ? String(n.requestId) : null,
    requestNumber: n.requestNumber ?? null,
    readAt: n.readAt ? new Date(n.readAt).toISOString() : null,
    createdAt: n.createdAt ? new Date(n.createdAt).toISOString() : null,
  };
}
