import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";
import { randomUUID } from "crypto";
import {
  PERIODS,
  checkItineraryMatchesProfile,
  formatZodIssues,
  generatedItinerarySchema,
  profileSchema,
} from "../lib/schemas.js";
import { buildPrompt } from "../lib/prompt.js";

const MODEL = "gemini-3.1-flash-lite";
const MAX_ATTEMPTS = 2; // first try + one retry when the output can't be used

const str = (description) => ({ type: SchemaType.STRING, description });

// Gemini's responseSchema for this profile. The allowed prefectures are fixed
// here so the model can't drift from the request. The day count is NOT: a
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
      items: {
        type: SchemaType.OBJECT,
        properties: {
          dayNumber: { type: SchemaType.INTEGER, description: "1-based day of the trip" },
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
            items: {
              type: SchemaType.OBJECT,
              properties: {
                period: { type: SchemaType.STRING, format: "enum", enum: PERIODS },
                area: str("Neighbourhood or area for this part of the day"),
                items: {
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
                },
              },
              required: ["period", "area", "items"],
            },
          },
        },
        required: ["dayNumber", "prefecture", "title", "slots"],
      },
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

// Parse and validate one model response. Returns { itinerary } or { problems }.
const readItinerary = (text, profile) => {
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return { problems: [`response is not valid JSON: ${err.message}`] };
  }
  const parsed = generatedItinerarySchema.safeParse(data);
  if (!parsed.success) {
    return { problems: formatZodIssues(parsed.error) };
  }
  const problems = checkItineraryMatchesProfile(parsed.data, profile);
  return problems.length ? { problems } : { itinerary: parsed.data };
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
    const genAI = new GoogleGenerativeAI(process.env.GEMINI);
    const model = genAI.getGenerativeModel({
      model: MODEL,
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: buildResponseSchema(profile),
      },
    });
    const prompt = buildPrompt(profile);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const result = await model.generateContent(prompt);
      const { itinerary, problems } = readItinerary(result.response.text(), profile);
      if (itinerary) {
        return res.status(200).json({ itinerary: addIds(itinerary) });
      }
      console.warn(
        `Gemini itinerary attempt ${attempt}/${MAX_ATTEMPTS} failed validation:`,
        problems.slice(0, 20)
      );
    }

    return res.status(502).json({
      error: "The AI returned an itinerary we couldn't read. Please try again.",
    });
  } catch (error) {
    if (error.status === 400) {
      // Gemini rejected the request itself (schema, config or prompt), so the
      // bug is in how we build it, not in the user's input.
      console.error(
        `BUG: Gemini rejected our request with 400 (lengthOfTrip ${profile.lengthOfTrip}, ` +
          `${profile.destinations.length} destination(s)). Check buildResponseSchema / buildPrompt.`,
        error.message
      );
    } else {
      console.error("Error fetching response from Gemini:", error);
    }
    if (error.status === 429) {
      return res.status(429).json({ error: "rate_limited" });
    }
    if (error.status === 503) {
      return res.status(503).json({ error: "model_overloaded" });
    }
    res.status(500).json({ error: "Failed to get response from Gemini API" });
  }
};
