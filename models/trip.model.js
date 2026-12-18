import { Schema } from "mongoose";
import mongoose from "mongoose";

const tripSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    id: {
      type: String,
      required: true,
      unique: true,
    },
    createdOn: {
      type: String,
      required: true,
    },
    // Set by PUT /trip/:id; same Date.now() string format as createdOn.
    updatedOn: {
      type: String,
    },
    destinations: {
      type: [String],
      required: true,
    },
    lengthOfTrip: {
      type: String,
      required: true,
    },
    arrivalAirport: {
      type: String,
    },
    departureAirport: {
      type: String,
    },
    timeOfArrival: {
      type: String,
    },
    timeOfDeparture: {
      type: String,
    },
    // Legacy markdown itinerary; trips created before structured itineraries.
    tripDetails: {
      type: String,
    },
    // Structured trips: the user's answers (lib/schemas.js profileSchema) and
    // the itinerary with IDs (itinerarySchema). Required for new trips by the
    // controller, not here, so legacy trips still load; they read back as null.
    profile: {
      type: Schema.Types.Mixed,
      default: null,
    },
    itinerary: {
      type: Schema.Types.Mixed,
      default: null,
    },
  },
);

export default mongoose.model("Trip", tripSchema);
