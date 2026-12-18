import { z } from "zod";

// "" and null from form inputs mean "not given".
const optionalText = z.preprocess(
  (v) => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v),
  z.string().trim().max(200).optional()
);

const requiredText = z.string().trim().min(1);

// All of the user's trip answers. Add new questions (group type, pace, focus,
// dietary needs, transport) as fields here; everything else reads from this.
export const profileSchema = z.object({
  destinations: z
    .array(requiredText, { error: "must be a list of destination names" })
    .min(1, "must contain at least one destination"),
  lengthOfTrip: z.coerce
    .number({ error: "must be a number of days" })
    .int("must be a whole number of days")
    .min(1, "must be between 1 and 31")
    .max(31, "must be between 1 and 31"),
  arrivalAirport: optionalText,
  departureAirport: optionalText,
  // Wall-clock times such as "10:30 am", kept exactly as entered.
  timeOfArrival: optionalText,
  timeOfDeparture: optionalText,
});

export const PERIODS = ["morning", "afternoon", "evening"];

// What Gemini returns (no IDs).
const generatedItemSchema = z.object({
  place: requiredText,
  note: requiredText,
});

const slotsInOrder = (slots) => {
  const order = slots.map((s) => PERIODS.indexOf(s.period));
  return order.every((p, i) => i === 0 || p > order[i - 1]);
};
const SLOT_ORDER_MESSAGE =
  "slots must be unique periods in morning, afternoon, evening order";

const generatedSlotSchema = z.object({
  period: z.enum(PERIODS),
  area: requiredText,
  items: z.array(generatedItemSchema).min(1).max(4),
});

const generatedDaySchema = z.object({
  dayNumber: z.number().int().min(1),
  prefecture: requiredText,
  title: requiredText,
  slots: z.array(generatedSlotSchema).min(1).max(3).refine(slotsInOrder, SLOT_ORDER_MESSAGE),
});

const tipSchema = z.object({
  title: requiredText,
  text: requiredText,
});

export const generatedItinerarySchema = z.object({
  overview: requiredText,
  days: z.array(generatedDaySchema).min(1),
  tips: z.array(tipSchema),
});

// The itinerary as the server returns and stores it (with IDs).
const itemSchema = generatedItemSchema.extend({
  id: requiredText,
  userAdded: z.boolean(),
});

const slotSchema = generatedSlotSchema.extend({
  id: requiredText,
  items: z.array(itemSchema).min(1).max(4),
});

const daySchema = generatedDaySchema.extend({
  id: requiredText,
  slots: z.array(slotSchema).min(1).max(3).refine(slotsInOrder, SLOT_ORDER_MESSAGE),
});

export const itinerarySchema = generatedItinerarySchema.extend({
  days: z.array(daySchema).min(1),
});

// Checks a schema can't express: one day per trip day, numbered 1..n, and
// every prefecture one of the chosen destinations. Returns a list of problems.
export const checkItineraryMatchesProfile = (itinerary, profile) => {
  const problems = [];
  if (itinerary.days.length !== profile.lengthOfTrip) {
    problems.push(
      `expected ${profile.lengthOfTrip} day(s), got ${itinerary.days.length}`
    );
  }
  const destinations = new Set(profile.destinations.map((d) => d.toLowerCase()));
  itinerary.days.forEach((day, i) => {
    if (day.dayNumber !== i + 1) {
      problems.push(`days[${i}].dayNumber is ${day.dayNumber}, expected ${i + 1}`);
    }
    if (!destinations.has(day.prefecture.toLowerCase())) {
      problems.push(
        `days[${i}].prefecture "${day.prefecture}" is not one of the destinations`
      );
    }
  });
  return problems;
};

// "destinations: must contain at least one destination" style messages for
// 400s and logs. prefix names the top-level field, e.g. "profile".
export const formatZodIssues = (error, prefix) =>
  error.issues.map((issue) => {
    const path = [prefix, ...issue.path].filter((p) => p !== undefined).join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
