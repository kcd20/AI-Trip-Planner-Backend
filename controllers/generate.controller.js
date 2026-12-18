import { randomUUID } from "crypto";
import {
  checkItineraryMatchesProfile,
  formatZodIssues,
  generatedItinerarySchema,
  profileSchema,
} from "../lib/schemas.js";
import { buildPrompt } from "../lib/prompt.js";
import { buildResponseSchema } from "../lib/geminiSchemas.js";
import { generateJson, sendGeminiError, sendUnreadable } from "../lib/gemini.js";

// Validate one parsed model response. Returns { value } or { problems }.
const readItinerary = (data, profile) => {
  const parsed = generatedItinerarySchema.safeParse(data);
  if (!parsed.success) {
    return { problems: formatZodIssues(parsed.error) };
  }
  const problems = checkItineraryMatchesProfile(parsed.data, profile);
  return problems.length ? { problems } : { value: parsed.data };
};

const addIds = (itinerary) => ({
  ...itinerary,
  days: itinerary.days.map((day, i) => {
    const dayId = `d${i + 1}`;
    return {
      id: dayId,
      ...day,
      slots: day.slots.map((slot) => ({
        id: `${dayId}-${slot.period}`,
        ...slot,
        items: slot.items.map((item) => ({
          id: randomUUID(),
          ...item,
          userAdded: false,
        })),
      })),
    };
  }),
});

export const postGenerateTrip = async (req, res) => {
  if (!req.body) {
    return res.status(400).json({ error: "request body is empty" });
  }

  // New clients send { profile }; older ones send the same fields flat.
  const rawProfile = req.body.profile ?? req.body;
  const parsedProfile = profileSchema.safeParse(rawProfile);
  if (!parsedProfile.success) {
    return res.status(400).json({
      error: "Invalid trip profile",
      details: formatZodIssues(parsedProfile.error),
    });
  }
  const profile = parsedProfile.data;

  try {
    const itinerary = await generateJson({
      prompt: buildPrompt(profile),
      responseSchema: buildResponseSchema(profile),
      read: (data) => readItinerary(data, profile),
      label: "itinerary",
    });
    if (!itinerary) return sendUnreadable(res);
    return res.status(200).json({ itinerary: addIds(itinerary) });
  } catch (error) {
    sendGeminiError(
      res,
      error,
      `generate, lengthOfTrip ${profile.lengthOfTrip}, ${profile.destinations.length} destination(s)`
    );
  }
};
