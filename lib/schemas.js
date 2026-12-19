import { z } from "zod";

// null from clients means "not given", same as leaving the key out.
const optional = (schema) =>
  z.preprocess((v) => (v === null ? undefined : v), schema.optional());

// "" and whitespace-only strings also mean "not given".
const optionalText = (max = 200) =>
  z.preprocess(
    (v) => (v === null || (typeof v === "string" && v.trim() === "") ? undefined : v),
    z.string().trim().max(max, `must be at most ${max} characters`).optional()
  );

const requiredText = z.string().trim().min(1);

const uniqueList = (values, max) =>
  z
    .array(z.enum(values))
    .max(max, `must have at most ${max} choices`)
    .refine((list) => new Set(list).size === list.length, "must not repeat a choice");

const intBetween = (min, max) =>
  z
    .number({ error: "must be a number" })
    .int("must be a whole number")
    .min(min, `must be between ${min} and ${max}`)
    .max(max, `must be between ${min} and ${max}`);

// Allowed answers for the trip questions; the prompt builder reads these too.
export const MONTH_PARTS = ["early", "mid", "late"];
export const GROUP_TYPES = ["solo", "couple", "friends", "family", "older"];
export const KIDS_AGES = ["under6", "6to12", "teens"];
export const INTERESTS = [
  "food", "history", "nature", "shopping", "popCulture",
  "onsen", "art", "nightlife", "themeParks", "other",
];
export const PACES = ["relaxed", "balanced", "packed"];
export const DIETS = ["none", "vegetarian", "halal", "allergies"];
export const DISNEY_CHOICES = ["disneyland", "disneysea", "both", "none"];
export const TRANSPORT_CHOICES = ["suggest", "pass", "ic"];

// All of the user's trip answers. Only destinations and lengthOfTrip are
// required; unanswered questions are left out. Add new questions here; the
// rest of the code reads from this. Unknown keys are stripped (z.object default).
export const profileSchema = z.object({
  destinations: z
    .array(requiredText, { error: "must be a list of destination names" })
    .min(1, "must contain at least one destination"),
  lengthOfTrip: z.coerce
    .number({ error: "must be a number of days" })
    .int("must be a whole number of days")
    .min(1, "must be between 1 and 31")
    .max(31, "must be between 1 and 31"),
  arrivalAirport: optionalText(),
  departureAirport: optionalText(),
  // Wall-clock times such as "10:30 am", kept exactly as entered.
  timeOfArrival: optionalText(),
  timeOfDeparture: optionalText(),

  // When
  travelMonth: optional(intBetween(1, 12)),
  monthPart: optional(z.enum(MONTH_PARTS)),
  cherryBlossom: optional(z.boolean()),
  autumnLeaves: optional(z.boolean()),

  // Who
  groupType: optional(z.enum(GROUP_TYPES)),
  groupSize: optional(intBetween(1, 50)),
  kidsAges: optional(uniqueList(KIDS_AGES, KIDS_AGES.length)),
  limitWalking: optional(z.boolean()),

  // What
  interests: optional(uniqueList(INTERESTS, 3)),
  otherInterest: optionalText(100), // what "other" in interests means
  pace: optional(z.enum(PACES)),
  diet: optional(z.enum(DIETS)),
  allergies: optionalText(200),
  disney: optional(z.enum(DISNEY_CHOICES)), // Tokyo Disney Resort
  usj: optional(z.boolean()), // a day at Universal Studios Japan
  dayTrips: optional(z.boolean()), // wants day trips outside the chosen destinations
  dayTripPicks: optional(
    // Day trips the user chose, in order; only used when dayTrips is true.
    z
      .array(z.string().trim().min(1, "must not be empty").max(60, "must be at most 60 characters"))
      .max(3, "must have at most 3 choices")
      .refine(
        (list) => new Set(list.map((d) => d.toLowerCase())).size === list.length,
        "must not repeat a choice"
      )
  ),

  // Getting around
  transport: optional(z.enum(TRANSPORT_CHOICES)),
  railPass: optionalText(100), // e.g. "JR Kansai Area Pass"
});

export const PERIODS = ["morning", "afternoon", "evening"];

// What Gemini returns (no IDs). station and travel are required here but
// optional in the stored schemas below; their limits match the stored ones so
// anything generated can be saved.
const generatedItemSchema = z.object({
  place: requiredText,
  note: requiredText,
  station: requiredText.max(120), // e.g. "Saga-Arashiyama (JR Sagano Line)"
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
  travel: requiredText.max(300), // how to get here from the previous part of the day
  items: z.array(generatedItemSchema).min(1).max(4),
});

const generatedDaySchema = z.object({
  dayNumber: z.number().int().min(1),
  prefecture: requiredText,
  title: requiredText,
  dayTrip: optionalText(60), // day-trip destination, e.g. "Nara"; prefecture stays where they sleep
  slots: z.array(generatedSlotSchema).min(1).max(3).refine(slotsInOrder, SLOT_ORDER_MESSAGE),
});

// What Gemini returns for /generate/refine: one day without its number, or
// one slot without its period (both already known).
export const refinedDaySchema = generatedDaySchema.omit({ dayNumber: true });
export const refinedSlotSchema = generatedSlotSchema.omit({ period: true });

const tipSchema = z.object({
  title: requiredText,
  text: requiredText,
});

export const generatedItinerarySchema = z.object({
  overview: requiredText,
  days: z.array(generatedDaySchema).min(1),
  tips: z.array(tipSchema),
});

// The itinerary as the server returns and stores it (with IDs). Saved trips
// can be edited, so this is looser than what Gemini must return: items can be
// userAdded with frontend-made ids, an item's note and a slot's area can be "",
// station and travel can be missing (user-added places, trips saved before
// they existed), and a day can have no slots.
const itemSchema = generatedItemSchema.extend({
  id: requiredText,
  note: z.string().trim(),
  station: optionalText(120),
  userAdded: z.boolean(),
});

const slotSchema = generatedSlotSchema.extend({
  id: requiredText,
  area: z.string().trim(),
  travel: optionalText(300),
  items: z.array(itemSchema).min(1).max(4),
});

const daySchema = generatedDaySchema.extend({
  id: requiredText,
  slots: z.array(slotSchema).max(3).refine(slotsInOrder, SLOT_ORDER_MESSAGE),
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

// Validates a structured trip body { profile, itinerary } for saving
// (POST /trip/create, PUT /trip/:id). Returns { profile, itinerary } with the
// parsed values, or { details } listing every problem.
export const validateStructuredTrip = (body) => {
  const profile = profileSchema.safeParse(body?.profile);
  const itinerary = itinerarySchema.safeParse(body?.itinerary);
  const details = [
    ...(profile.success ? [] : formatZodIssues(profile.error, "profile")),
    ...(itinerary.success ? [] : formatZodIssues(itinerary.error, "itinerary")),
  ];
  if (profile.success && itinerary.success) {
    details.push(
      ...checkItineraryMatchesProfile(itinerary.data, profile.data).map(
        (m) => `itinerary: ${m}`
      )
    );
  }
  return details.length
    ? { details }
    : { profile: profile.data, itinerary: itinerary.data };
};

// POST /generate/refine: { profile, itinerary, dayId, period?, request? }.
// Returns the parsed values plus the day being refined, or { details }.
const refineOptionsSchema = z.object({
  dayId: requiredText,
  period: optional(z.enum(PERIODS)), // absent = the whole day
  request: optionalText(300), // absent = suggest a different alternative
});

export const validateRefineRequest = (body) => {
  const trip = validateStructuredTrip(body);
  const options = refineOptionsSchema.safeParse(body ?? {});
  const details = [
    ...(trip.details ?? []),
    ...(options.success ? [] : formatZodIssues(options.error)),
  ];
  if (details.length) return { details };

  const day = trip.itinerary.days.find((d) => d.id === options.data.dayId);
  if (!day) return { details: ["dayId: no day with this id in the itinerary"] };

  return { ...trip, ...options.data, day };
};
