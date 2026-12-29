import { Router } from "express";
import express from "express";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { CollectionRequest } from "../models/CollectionRequest.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError, asyncHandler } from "../utils/AppError.js";
import { serializeRequest } from "../utils/requests.js";
import { getStripe, getStripeWebhookSecret } from "../utils/stripe.js";
import { createNotification } from "../utils/notifications.js";

export const paymentRouter = Router();
export const paymentWebhookRouter = Router();

function assertObjectId(id, label = "request identifier") {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, `The provided ${label} is invalid`, "INVALID_IDENTIFIER");
  }
  return new mongoose.Types.ObjectId(id);
}

function toCents(amount) {
  return Math.round((Number(amount) + Number.EPSILON) * 100);
}

paymentRouter.post(
  "/create-checkout-session",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const requestId = assertObjectId(req.body?.requestId);
    const request = await CollectionRequest.findOne({
      _id: requestId,
      "customer.userId": new mongoose.Types.ObjectId(req.user.id),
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

    const amount = Number(request.finalTotal);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError(409, "This request does not have a valid final payable amount.", "INVALID_PAYMENT_AMOUNT");
    }

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      client_reference_id: String(request._id),
      customer_email: req.user.email || undefined,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: env.stripeCurrency,
            unit_amount: toCents(amount),
            product_data: {
              name: `EcoSync collection ${request.requestNumber}`,
              description: `Waste collection payment for request ${request.requestNumber}`,
            },
          },
        },
      ],
      metadata: {
        requestId: String(request._id),
        requestNumber: request.requestNumber,
        customerId: String(req.user.id),
      },
      payment_intent_data: {
        metadata: {
          requestId: String(request._id),
          requestNumber: request.requestNumber,
          customerId: String(req.user.id),
        },
      },
      success_url: `${env.clientUrl}/dashboard/requests/${request._id}?payment=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.clientUrl}/dashboard/requests/${request._id}?payment=cancelled`,
    });

    await CollectionRequest.updateOne(
      { _id: request._id, status: "AWAITING_PAYMENT" },
      {
        $set: { paymentStatus: "PENDING" },
        $push: {
          statusHistory: {
            status: "AWAITING_PAYMENT",
            at: new Date(),
            note: "Stripe checkout session created (payment pending)",
          },
        },
      }
    );

    res.json({ success: true, data: { url: session.url, sessionId: session.id } });
  })
);

async function markPaidFromStripe({ requestId, amountTotal, currency, sessionId, paymentIntentId }) {
  if (!mongoose.isValidObjectId(requestId)) return null;
  const request = await CollectionRequest.findById(requestId).lean();
  if (!request) return null;
  if (request.status === "PAID" || request.status === "COMPLETED") return request;
  if (request.status !== "AWAITING_PAYMENT") return request;

  // Optional amount sanity check when Stripe amount is present.
  if (typeof amountTotal === "number" && Number.isFinite(request.finalTotal)) {
    const expected = toCents(request.finalTotal);
    if (amountTotal !== expected) {
      // Do not auto-mark paid if amount mismatches; record failure note.
      await CollectionRequest.updateOne(
        { _id: request._id, status: "AWAITING_PAYMENT" },
        {
          $set: { paymentStatus: "FAILED" },
          $push: {
            statusHistory: {
              status: "AWAITING_PAYMENT",
              at: new Date(),
              note: `Stripe payment amount mismatch (${amountTotal} ${currency || ""} != expected ${expected}).`,
            },
          },
        }
      );
      return null;
    }
  }

  const now = new Date();
  const noteParts = ["Stripe payment confirmed"];
  if (sessionId) noteParts.push(`session ${sessionId}`);
  if (paymentIntentId) noteParts.push(`intent ${paymentIntentId}`);

  const updated = await CollectionRequest.findOneAndUpdate(
    { _id: request._id, status: "AWAITING_PAYMENT" },
    {
      $set: { status: "PAID", paymentStatus: "PAID" },
      $push: { statusHistory: { status: "PAID", at: now, note: noteParts.join(" · ").slice(0, 300) } },
    },
    { new: true }
  ).lean();

  if (updated) {
    await createNotification({
      userId: updated.customer.userId,
      role: "customer",
      type: "payment.completed",
      title: "Payment completed",
      message: `Payment for request ${updated.requestNumber} was confirmed.`,
      requestId: updated._id,
      requestNumber: updated.requestNumber,
    });
  }

  return updated;
}

async function markFailedFromStripe({ requestId, reason }) {
  if (!mongoose.isValidObjectId(requestId)) return null;
  const now = new Date();
  return CollectionRequest.findOneAndUpdate(
    { _id: new mongoose.Types.ObjectId(requestId), status: "AWAITING_PAYMENT" },
    {
      $set: { paymentStatus: "FAILED" },
      $push: { statusHistory: { status: "AWAITING_PAYMENT", at: now, note: (reason || "Stripe payment failed").slice(0, 300) } },
    },
    { new: true }
  ).lean();
}

paymentWebhookRouter.post(
  "/webhook",
  express.raw({ type: "application/json" }),
  asyncHandler(async (req, res) => {
    const stripe = getStripe();
    const signature = req.headers["stripe-signature"];
    if (!signature || typeof signature !== "string") {
      throw new AppError(400, "Missing Stripe signature", "STRIPE_SIGNATURE_MISSING");
    }

    let event;
    try {
      event = stripe.webhooks.constructEvent(req.body, signature, getStripeWebhookSecret());
    } catch (error) {
      throw new AppError(400, `Webhook signature verification failed: ${error.message}`, "STRIPE_WEBHOOK_INVALID");
    }

    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      if (session.payment_status === "paid") {
        await markPaidFromStripe({
          requestId: session.metadata?.requestId || session.client_reference_id,
          amountTotal: session.amount_total,
          currency: session.currency,
          sessionId: session.id,
          paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id,
        });
      }
    } else if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
      const session = event.data.object;
      await markFailedFromStripe({
        requestId: session.metadata?.requestId || session.client_reference_id,
        reason: event.type === "checkout.session.expired" ? "Stripe checkout session expired" : "Stripe async payment failed",
      });
    } else if (event.type === "payment_intent.payment_failed") {
      const intent = event.data.object;
      await markFailedFromStripe({ requestId: intent.metadata?.requestId, reason: "Stripe payment failed" });
    }

    res.json({ received: true });
  })
);

// Utility endpoint for client to confirm after redirect (no-op if webhook already handled)
paymentRouter.get(
  "/checkout-session/:sessionId",
  requireAuth,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(req.params.sessionId);
    const requestId = session.metadata?.requestId || session.client_reference_id;
    if (!requestId || !mongoose.isValidObjectId(requestId)) {
      throw new AppError(404, "Payment session request not found", "REQUEST_NOT_FOUND");
    }
    const request = await CollectionRequest.findOne({
      _id: new mongoose.Types.ObjectId(requestId),
      "customer.userId": new mongoose.Types.ObjectId(req.user.id),
    }).lean();
    if (!request) throw new AppError(404, "Collection request not found", "REQUEST_NOT_FOUND");

    // If webhook hasn't arrived yet but Stripe says paid, mark paid as a safe fallback.
    if (session.payment_status === "paid" && request.status === "AWAITING_PAYMENT") {
      const updated = await markPaidFromStripe({
        requestId,
        amountTotal: session.amount_total,
        currency: session.currency,
        sessionId: session.id,
        paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id,
      });
      if (updated) return res.json({ success: true, data: { paymentStatus: updated.paymentStatus, request: serializeRequest(updated) } });
    }

    res.json({ success: true, data: { paymentStatus: request.paymentStatus, request: serializeRequest(request) } });
  })
);
