import mongoose from "mongoose";

const serviceAreaSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Area name is required"],
      trim: true,
      maxlength: [100, "Area name cannot exceed 100 characters"],
    },
    city: {
      type: String,
      required: [true, "City or district is required"],
      trim: true,
      maxlength: [100, "City or district cannot exceed 100 characters"],
    },
    description: {
      type: String,
      required: [true, "Short description is required"],
      trim: true,
      maxlength: [500, "Description cannot exceed 500 characters"],
    },
    active: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
    collection: "serviceareas",
  }
);

serviceAreaSchema.index({ name: 1, city: 1 }, { unique: true });

export const ServiceArea =
  mongoose.models.ServiceArea ??
  mongoose.model("ServiceArea", serviceAreaSchema);
