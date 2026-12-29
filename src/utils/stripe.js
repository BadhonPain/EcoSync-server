import Stripe from "stripe";
import { env } from "../config/env.js";
import { AppError } from "./AppError.js";

let stripeClient = null;

export function getStripe() {
  if (!env.stripeSecretKey) {
    throw new AppError(
      503,
      "Stripe payments are not configured. Add STRIPE_SECRET_KEY to the server environment.",
      "STRIPE_NOT_CONFIGURED"
    );
  }
  if (!stripeClient) {
    stripeClient = new Stripe(env.stripeSecretKey);
  }
  return stripeClient;
}

export function getStripeWebhookSecret() {
  if (!env.stripeWebhookSecret) {
    throw new AppError(
      503,
      "Stripe webhook is not configured. Add STRIPE_WEBHOOK_SECRET to the server environment.",
      "STRIPE_WEBHOOK_NOT_CONFIGURED"
    );
  }
  return env.stripeWebhookSecret;
}
