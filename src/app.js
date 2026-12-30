import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import adminOperatorRoutes from "./routes/admin-operators.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import adminAnalyticsRoutes from "./routes/admin-analytics.routes.js";
import areaRoutes from "./routes/area.routes.js";
import categoryRoutes from "./routes/category.routes.js";
import customerRoutes from "./routes/customer.routes.js";
import healthRoutes from "./routes/health.routes.js";
import meRoutes from "./routes/me.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import operatorRoutes from "./routes/operator.routes.js";
import { paymentRouter, paymentWebhookRouter } from "./routes/payment.routes.js";
import uploadRoutes from "./routes/upload.routes.js";
import assistantRoutes from "./routes/assistant.routes.js";
import statsRoutes from "./routes/stats.routes.js";
import { AppError } from "./utils/AppError.js";

const app = express();

app.disable("x-powered-by");

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || env.corsOrigins.includes(origin.replace(/\/+$/, ""))) {
        return callback(null, true);
      }
      return callback(
        new AppError(403, "Origin is not allowed by CORS", "CORS_FORBIDDEN")
      );
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// Stripe webhook must receive the raw request body for signature verification.
app.use("/api/payments", paymentWebhookRouter);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

app.use("/api", healthRoutes);
app.use("/api", meRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api", uploadRoutes);
app.use("/api/assistant", assistantRoutes);
app.use("/api/stats", statsRoutes);
app.use("/api", categoryRoutes);
app.use("/api", areaRoutes);
app.use("/api/customer", customerRoutes);
app.use("/api/operator", operatorRoutes);
app.use("/api/payments", paymentRouter);
app.use("/api/admin", adminAnalyticsRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/admin", adminOperatorRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
