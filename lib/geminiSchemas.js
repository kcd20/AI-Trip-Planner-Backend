// Gemini responseSchemas (SDK SchemaType format) for /generate and
// /generate/refine. Their zod counterparts in lib/schemas.js validate what
// comes back.
import { SchemaType } from "@google/generative-ai";
import { PERIODS } from "./schemas.js";

const str = (description) => ({ type: SchemaType.STRING, description });

// 1-4 places in one part of a day.
const itemsSchema = {
  type: SchemaType.ARRAY,
  minItems: 1,
  maxItems: 4,
  items: {
    type: SchemaType.OBJECT,
    properties: {
      place: str("Name of the place or activity"),
      note: str("One or two sentences on what to do there"),
    },
    required: ["place", "note"],
  },
};

// One part of a day. withPeriod: false when the period is already known
// (refining one period).
export const buildSlotSchema = ({ withPeriod = true } = {}) => ({
  type: SchemaType.OBJECT,
  properties: {
    ...(withPeriod && {
      period: { type: SchemaType.STRING, format: "enum", enum: PERIODS },
    }),
    area: str("Neighbourhood or area for this part of the day"),
    items: itemsSchema,
  },
  required: [...(withPeriod ? ["period"] : []), "area", "items"],
});

// One day. The allowed prefectures are fixed here so the model can't drift
// from the request. withDayNumber: false when refining a day that keeps its
// number.
export const buildDaySchema = (profile, { withDayNumber = true } = {}) => ({
  type: SchemaType.OBJECT,
  properties: {
    ...(withDayNumber && {
      dayNumber: { type: SchemaType.INTEGER, description: "1-based day of the trip" },
    }),
    prefecture: {
      type: SchemaType.STRING,
      format: "enum",
      enum: [...new Set(profile.destinations)],
      description: "Where this day is spent; one of the chosen destinations",
    },
    title: str("Short theme for the day"),
    slots: {
      type: SchemaType.ARRAY,
      minItems: 1,
      maxItems: 3,
      items: buildSlotSchema(),
    },
  },
  required: [...(withDayNumber ? ["dayNumber"] : []), "prefecture", "title", "slots"],
});

// The whole itinerary for /generate. The day count is NOT fixed here: a
// minItems/maxItems of lengthOfTrip on days, combined with the nested
// slot/item limits, makes Gemini reject 7+ day trips with 400 "too many states
// for serving". The prompt states the day count instead, and
// checkItineraryMatchesProfile enforces it after parsing (with a retry).
export const buildResponseSchema = (profile) => ({
  type: SchemaType.OBJECT,
  properties: {
    overview: str("2-4 sentence summary of the whole trip"),
    days: {
      type: SchemaType.ARRAY,
      items: buildDaySchema(profile),
    },
    tips: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          title: str("Short label, e.g. Transport"),
          text: str("The tip"),
        },
        required: ["title", "text"],
      },
    },
  },
  required: ["overview", "days", "tips"],
});
