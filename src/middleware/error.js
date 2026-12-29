import { AppError } from "../utils/AppError.js";

export function notFoundHandler(req, _res, next) {
  next(
    new AppError(
      404,
      `Route ${req.method} ${req.originalUrl} was not found`,
      "NOT_FOUND"
    )
  );
}

export function errorHandler(err, _req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = 500;
  let code = "INTERNAL_SERVER_ERROR";
  let message = "Something went wrong on the server";
  let details;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err?.name === "ValidationError") {
    statusCode = 400;
    code = "VALIDATION_ERROR";
    message = "Please check the submitted data";
    details = Object.fromEntries(
      Object.entries(err.errors ?? {}).map(([key, value]) => [key, value.message])
    );
  } else if (err?.name === "CastError") {
    statusCode = 400;
    code = "INVALID_IDENTIFIER";
    message = "The provided identifier is invalid";
  } else if (err?.code === 11000) {
    statusCode = 409;
    code = "DUPLICATE_RESOURCE";
    message = "A record with these details already exists";
    details = err.keyValue;
  } else if (err?.type === "entity.parse.failed") {
    statusCode = 400;
    code = "INVALID_JSON";
    message = "Request body must be valid JSON";
  }

  if (statusCode >= 500) {
    console.error("[server] Unhandled error:", err);
  }

  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  });
}
