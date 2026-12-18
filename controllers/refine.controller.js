import {
  checkItineraryMatchesProfile,
  formatZodIssues,
  itinerarySchema,
  refinedDaySchema,
  refinedSlotSchema,
  validateRefineRequest,
} from "../lib/schemas.js";
import { buildRefinePrompt } from "../lib/prompt.js";
import { buildDaySchema, buildSlotSchema } from "../lib/geminiSchemas.js";
import { generateJson, sendGeminiError, sendUnreadable } from "../lib/gemini.js";
import { isPeriodFullOfUserPlaces, mergeRefinedDay, userAddedItems } from "../lib/refine.js";

// Validates one parsed Gemini response, merges it into the day and checks the
// whole itinerary still holds together. Returns { value: day } or { problems }.
const readRefinedDay = (data, { profile, itinerary, day, period }) => {
  const parsed = (period ? refinedSlotSchema : refinedDaySchema).safeParse(data);
  if (!parsed.success) {
    return { problems: formatZodIssues(parsed.error) };
  }

  const merged = mergeRefinedDay({ day, period, generated: parsed.data });
  const candidate = {
    ...itinerary,
    days: itinerary.days.map((d) => (d.id === day.id ? merged : d)),
  };
  const checked = itinerarySchema.safeParse(candidate);
  if (!checked.success) {
    return { problems: formatZodIssues(checked.error, "itinerary") };
  }
  const problems = checkItineraryMatchesProfile(checked.data, profile);
  if (problems.length) return { problems };

  return { value: checked.data.days.find((d) => d.id === day.id) };
};

// POST /generate/refine: rework one day, or one period of a day, keeping the
// places the user added themselves. Responds { day } with the full new day.
export const postRefineTrip = async (req, res) => {
  const input = validateRefineRequest(req.body);
  if (input.details) {
    return res.status(400).json({ error: "Invalid refine request", details: input.details });
  }
  const { profile, itinerary, day, period, request } = input;

  if (period && isPeriodFullOfUserPlaces(day, period)) {
    return res.status(400).json({ error: "That part of the day is already full of your own places." });
  }

  try {
    const refined = await generateJson({
      prompt: buildRefinePrompt({
        profile,
        itinerary,
        day,
        period,
        request,
        kept: userAddedItems(day, period),
      }),
      responseSchema: period
        ? buildSlotSchema({ withPeriod: false })
        : buildDaySchema(profile, { withDayNumber: false }),
      read: (data) => readRefinedDay(data, { profile, itinerary, day, period }),
      label: `refine ${period ?? "day"}`,
    });
    if (!refined) return sendUnreadable(res);
    return res.status(200).json({ day: refined });
  } catch (error) {
    sendGeminiError(res, error, `refine, ${day.id}${period ? `-${period}` : ""}, lengthOfTrip ${profile.lengthOfTrip}`);
  }
};
