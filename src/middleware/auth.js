import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { getDb } from "../db/mongo.js";
import { AppError } from "../utils/AppError.js";

const JWKS = createRemoteJWKSet(new URL(env.jwksUrl));

function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }
  return header.slice(7).trim() || null;
}

/**
 * Verifies the Better Auth JWT, then loads the user from MongoDB so role
 * changes and account deactivation take effect without waiting for token expiry.
 */
export async function requireAuth(req, _res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError(401, "Authentication is required", "UNAUTHENTICATED");
    }

    let payload;
    try {
      const verified = await jwtVerify(token, JWKS, {
        issuer: env.jwtIssuer,
        audience: env.jwtAudience,
      });
      payload = verified.payload;
    } catch {
      throw new AppError(
        401,
        "Your session token is invalid or has expired",
        "INVALID_TOKEN"
      );
    }

    if (!payload.sub || !ObjectId.isValid(payload.sub)) {
      throw new AppError(401, "Token subject is invalid", "INVALID_TOKEN");
    }

    const user = await getDb()
      .collection("user")
      .findOne({ _id: new ObjectId(payload.sub) });

    if (!user) {
      throw new AppError(401, "Account no longer exists", "ACCOUNT_NOT_FOUND");
    }

    if (user.banned) {
      throw new AppError(
        403,
        user.banReason ||
          "Your account has been deactivated. Please contact support.",
        "ACCOUNT_DISABLED"
      );
    }

    req.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role ?? "customer",
      phoneNumber: user.phoneNumber ?? null,
      image: user.image ?? null,
      emailVerified: Boolean(user.emailVerified),
    };
    req.auth = {
      tokenRole: payload.role,
      tokenEmail: payload.email,
    };

    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, "Authentication is required", "UNAUTHENTICATED"));
    }
    if (!roles.includes(req.user.role)) {
      return next(
        new AppError(
          403,
          "You do not have permission to access this resource",
          "FORBIDDEN"
        )
      );
    }
    next();
  };
}
