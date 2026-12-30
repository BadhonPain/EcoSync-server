import mongoose from "mongoose";
import { env } from "../config/env.js";

let cached;

export async function connectDB() {
  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    return mongoose.connection;
  }
  if (cached) return cached;

  mongoose.set("strictQuery", true);
  cached = mongoose
    .connect(env.mongodbUri, {
      dbName: env.dbName,
      serverSelectionTimeoutMS: 10_000,
    })
    .then(async (connection) => {
      await connection.connection.db.admin().ping();
      console.log(
        `[db] MongoDB connected (${connection.connection.host}/${connection.connection.name})`
      );
      return connection.connection;
    })
    .catch((error) => {
      cached = undefined;
      throw error;
    });

  return cached;
}

export function getDb() {
  if (!mongoose.connection.db) {
    throw new Error("Database connection has not been established");
  }
  return mongoose.connection.db;
}

export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
