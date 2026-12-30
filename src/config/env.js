import "dotenv/config";

const trimTrailingSlash = (value) => value.replace(/\/+$/, "");

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const authUrl = trimTrailingSlash(
  process.env.BETTER_AUTH_URL?.trim() || "http://localhost:3000"
);

const corsOrigins = (
  process.env.CORS_ORIGINS ||
  process.env.CLIENT_URL ||
  authUrl
)
  .split(",")
  .map((origin) => trimTrailingSlash(origin.trim()))
  .filter(Boolean);

const clientUrl = trimTrailingSlash(
  process.env.CLIENT_URL?.trim() || corsOrigins[0] || "http://localhost:3000"
);

export const env = {
  nodeEnv: process.env.NODE_ENV?.trim() || "development",
  port: Number(process.env.PORT || 5000),
  mongodbUri: required("MONGODB_URI"),
  dbName: process.env.DB_NAME?.trim() || "ecosync-db",
  authUrl,
  clientUrl,
  jwksUrl: `${authUrl}/api/auth/jwks`,
  corsOrigins,
  jwtIssuer: process.env.JWT_ISSUER?.trim() || "ecosync-client",
  jwtAudience: process.env.JWT_AUDIENCE?.trim() || "ecosync-api",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY?.trim() || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET?.trim() || "",
  stripeCurrency: (process.env.STRIPE_CURRENCY?.trim() || "usd").toLowerCase(),
  imgbbApiKey: process.env.IMGBB_API_KEY?.trim() || "",
  aiApiKey:
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.AI_API_KEY?.trim() ||
    "",
  aiModel:
    process.env.GEMINI_MODEL?.trim() ||
    process.env.GEMINI_MODEl?.trim() ||
    process.env.AI_MODEL?.trim() ||
    "gemini-2.0-flash",
};
