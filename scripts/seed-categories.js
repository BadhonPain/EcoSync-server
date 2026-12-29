import "dotenv/config";
import mongoose from "mongoose";
import { env } from "../src/config/env.js";
import { Category } from "../src/models/Category.js";

const categories = [
  {
    name: "Organic & Food Waste",
    slug: "organic-food-waste",
    shortDescription:
      "Fruit and vegetable scraps, garden trimmings and other compostable kitchen waste.",
    description:
      "Organic waste is collected separately and turned into nutrient-rich compost instead of being sent to landfill. Keep it free of plastic bags, packaging and cooked oils.",
    image: "/categories/organic-food-waste.svg",
    pricePerKg: 1.5,
    acceptedExamples: [
      "Fruit and vegetable scraps",
      "Garden trimmings and leaves",
      "Tea bags and coffee grounds",
      "Cooked food leftovers",
    ],
  },
  {
    name: "Plastic",
    slug: "plastic",
    shortDescription:
      "Clean bottles, containers, packaging films and rigid household plastics.",
    description:
      "Rinse plastic items and remove lids where possible so they can be sorted by polymer type and recycled into new products.",
    image: "/categories/plastic.svg",
    pricePerKg: 6,
    acceptedExamples: [
      "PET bottles",
      "HDPE containers and jugs",
      "Plastic packaging films",
      "Rigid plastic tubs",
    ],
  },
  {
    name: "Paper & Cardboard",
    slug: "paper-cardboard",
    shortDescription:
      "Newspapers, magazines, office paper, cartons and flattened cardboard boxes.",
    description:
      "Keep paper and cardboard dry and clean. Flatten boxes to save space and remove any plastic wrap or food residue before collection.",
    image: "/categories/paper-cardboard.svg",
    pricePerKg: 3,
    acceptedExamples: [
      "Newspapers and magazines",
      "Office and printer paper",
      "Corrugated cardboard boxes",
      "Paper cartons and envelopes",
    ],
  },
  {
    name: "Glass",
    slug: "glass",
    shortDescription:
      "Glass bottles and jars sorted by colour for closed-loop recycling.",
    description:
      "Glass can be recycled endlessly without losing quality. Empty and rinse bottles and jars, and avoid mixing in broken window glass or ceramics.",
    image: "/categories/glass.svg",
    pricePerKg: 4,
    acceptedExamples: [
      "Glass bottles",
      "Food jars",
      "Cosmetic glass containers",
      "Rinsed glass containers",
    ],
  },
  {
    name: "Metal",
    slug: "metal",
    shortDescription:
      "Aluminium cans, steel tins, scrap metal and clean foil containers.",
    description:
      "Metals are highly valuable recyclables. Empty and rinse cans and tins, and keep sharp edges safely wrapped for collection.",
    image: "/categories/metal.svg",
    pricePerKg: 12,
    acceptedExamples: [
      "Aluminium beverage cans",
      "Steel food tins",
      "Clean aluminium foil",
      "Small metal scrap",
    ],
  },
  {
    name: "E-Waste",
    slug: "e-waste",
    shortDescription:
      "Small electronics, cables, chargers and batteries handled safely and securely.",
    description:
      "Electronic waste contains valuable materials and hazardous components. Our operators collect it separately so it can be dismantled and recycled responsibly.",
    image: "/categories/e-waste.svg",
    pricePerKg: 25,
    acceptedExamples: [
      "Mobile phones and tablets",
      "Chargers and cables",
      "Small household appliances",
      "Keyboards and accessories",
    ],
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

  for (const category of categories) {
    const result = await Category.updateOne(
      { slug: category.slug },
      { $setOnInsert: category },
      { upsert: true }
    );
    if (result.upsertedCount > 0) created += 1;
    else skipped += 1;
  }

  console.log(
    `[seed] Categories ready in ${env.dbName}: ${created} created, ${skipped} already existed.`
  );
}

main()
  .catch((error) => {
    console.error("[seed] Failed to seed categories:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
