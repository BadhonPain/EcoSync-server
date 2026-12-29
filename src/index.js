import app from "./app.js";
import { env } from "./config/env.js";
import { connectDB, disconnectDB } from "./db/mongo.js";

async function start() {
  try {
    await connectDB();
    const server = app.listen(env.port, () => {
      console.log(`[server] EcoSync API listening on http://localhost:${env.port}`);
      console.log(`[server] Health check: http://localhost:${env.port}/api/health`);
    });

    const shutdown = async (signal) => {
      console.log(`[server] Received ${signal}, shutting down...`);
      server.close(async () => {
        await disconnectDB();
        process.exit(0);
      });
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    console.error("[server] Failed to start:", error);
    process.exit(1);
  }
}

start();
