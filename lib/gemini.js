// Shared Gemini call for /generate and /generate/refine: same model and
// config, one retry when the output can't be used, same error responses.
import { GoogleGenerativeAI } from "@google/generative-ai";

const MODEL = "gemini-3.1-flash-lite";
const MAX_ATTEMPTS = 2; // first try + one retry when the output can't be used

// Asks Gemini for JSON matching responseSchema and hands the parsed JSON to
// read(data), which returns { value } when it's usable or { problems: string[] }
// when it isn't. Returns the first usable value, or undefined after
// MAX_ATTEMPTS unusable responses. Gemini API errors are thrown.
export const generateJson = async ({ prompt, responseSchema, read, label }) => {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI);
  const model = genAI.getGenerativeModel({
    model: MODEL,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema,
    },
  });

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const result = await model.generateContent(prompt);
    let data;
    let outcome;
    try {
      data = JSON.parse(result.response.text());
    } catch (err) {
      outcome = { problems: [`response is not valid JSON: ${err.message}`] };
    }
    outcome ??= read(data);
    if (outcome.problems === undefined) return outcome.value;
    console.warn(
      `Gemini ${label} attempt ${attempt}/${MAX_ATTEMPTS} failed validation:`,
      outcome.problems.slice(0, 20)
    );
  }
  return undefined;
};

export const sendUnreadable = (res) =>
  res.status(502).json({
    error: "The AI returned an itinerary we couldn't read. Please try again.",
  });

// Maps an error thrown by generateJson to a response. context describes the
// request for the log (no user data beyond sizes and ids).
export const sendGeminiError = (res, error, context) => {
  if (error.status === 400) {
    // Gemini rejected the request itself (schema, config or prompt), so the
    // bug is in how we build it, not in the user's input.
    console.error(
      `BUG: Gemini rejected our request with 400 (${context}). ` +
        "Check the response schema (lib/geminiSchemas.js) / prompt (lib/prompt.js).",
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
};
