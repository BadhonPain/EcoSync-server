import "dotenv/config";
import mongoose from "mongoose";
import { env } from "../src/config/env.js";
import { ServiceArea } from "../src/models/ServiceArea.js";

const areas = [
  {
    name: "Dhanmondi",
    city: "Dhaka",
    description:
      "Residential and commercial pickup coverage across Dhanmondi and nearby neighbourhoods.",
  },
  {
    name: "Gulshan",
    city: "Dhaka",
    description:
      "Scheduled household and office collections throughout Gulshan and surrounding areas.",
  },
  {
    name: "Uttara",
    city: "Dhaka",
    description:
      "Doorstep waste collection for homes, apartments and businesses in Uttara.",
  },
  {
    name: "Agrabad",
    city: "Chattogram",
    description:
      "Collection services for households and commercial premises in Agrabad.",
  },
];

async function main() {
  await mongoose.connect(env.mongodbUri, {
    dbName: env.dbName,
    serverSelectionTimeoutMS: 10_000,
  });
  await mongoose.connection.db.admin().ping();

  let created = 0;
  let skipped = 0;

  for (const area of areas) {
    const existing = await ServiceArea.findOne({
      name: area.name,
      city: area.city,
    });
    if (existing) {
      skipped += 1;
      continue;
    }
    await ServiceArea.create(area);
    created += 1;
  }

  console.log(
    `[seed] Service areas ready in ${env.dbName}: ${created} created, ${skipped} already existed.`
  );
}

main()
  .catch((error) => {
    console.error("[seed] Failed to seed service areas:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
