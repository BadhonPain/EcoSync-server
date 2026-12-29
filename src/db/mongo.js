import mongoose from "mongoose";
import { env } from "../config/env.js";

export async function connectDB() {
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.mongodbUri, {
    dbName: env.dbName,
    serverSelectionTimeoutMS: 10_000,
  });
  return mongoose.connection;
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
