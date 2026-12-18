import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";
import { randomUUID } from "crypto";
import {
  PERIODS,
  checkItineraryMatchesProfile,
  formatZodIssues,
  generatedItinerarySchema,
  profileSchema,
} from "../lib/schemas.js";

const MODEL = "gemini-3.1-flash-lite";
const MAX_ATTEMPTS = 2; // first try + one retry when the output can't be used

const str = (description) => ({ type: SchemaType.STRING, description });

// Gemini's responseSchema for this profile. The day count and the allowed
// prefectures are fixed here so the model can't drift from the request.
const buildResponseSchema = (profile) => ({
  type: SchemaType.OBJECT,
  properties: {
    overview: str("2-4 sentence summary of the whole trip"),
    days: {
      type: SchemaType.ARRAY,
      minItems: profile.lengthOfTrip,
      maxItems: profile.lengthOfTrip,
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

const buildPrompt = (profile) => {
  const lines = [
    `Destination(s): ${profile.destinations.join(", ")}`,
    `Length of trip: ${profile.lengthOfTrip} day(s)`,
  ];
  if (profile.arrivalAirport) lines.push(`Arrival airport: ${profile.arrivalAirport}`);
  if (profile.timeOfArrival) lines.push(`Arrival time (local, day 1): ${profile.timeOfArrival}`);
  if (profile.departureAirport) lines.push(`Departure airport: ${profile.departureAirport}`);
  if (profile.timeOfDeparture)
    lines.push(`Departure time (local, day ${profile.lengthOfTrip}): ${profile.timeOfDeparture}`);

  return `You are planning a travel itinerary in Japan.

Trip details:
${lines.map((l) => `- ${l}`).join("\n")}

Write the itinerary as JSON matching the response schema:
- "overview": 2-4 sentences summarising the trip.
- "days": exactly ${profile.lengthOfTrip} day object(s), dayNumber 1 to ${profile.lengthOfTrip} in order.
- Each day's "prefecture" must be exactly one of: ${profile.destinations.join(", ")}. Group days by destination so the traveller isn't moving back and forth, and include every destination if the trip is long enough.
- Each day has "slots" for "morning", "afternoon" and "evening", in that order. Each slot names the "area" it takes place in and lists 1 to 4 "items" (a "place" and a short "note").
- Keep travel realistic: places in a slot should be near each other, and account for the travel time when moving between areas or cities (for example by Shinkansen).
- If an arrival time is given, day 1 starts after landing and getting from the arrival airport into the city; leave out slots that end before then. If a departure time is given, the last day must leave enough time to reach the departure airport (about 2-3 hours before the flight); leave out slots after that.
- "tips": a few practical tips (transport, passes, etiquette, food) for these destinations.
- Do not include any IDs or fields that are not in the schema.`;
};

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
    console.error("Error fetching response from Gemini:", error);
    if (error.status === 429) {
      return res.status(429).json({ error: "rate_limited" });
    }
    if (error.status === 503) {
      return res.status(503).json({ error: "model_overloaded" });
    }
    res.status(500).json({ error: "Failed to get response from Gemini API" });
  }
};
