// Builds the Gemini prompt from a validated trip profile (lib/schemas.js).

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const KIDS_AGE_LABELS = {
  under6: "under 6",
  "6to12": "6 to 12",
  teens: "teenagers",
};

const INTEREST_LABELS = {
  food: "food",
  history: "history and temples",
  nature: "nature",
  shopping: "shopping",
  popCulture: "anime, manga and pop culture",
  onsen: "onsen (hot springs)",
  art: "art and museums",
  nightlife: "nightlife",
  themeParks: "theme parks",
};

// Free text from the user, quoted so it reads as data in the prompt.
const quote = (text) => JSON.stringify(text);

const tripDetails = (p) => {
  const lines = [
    `Destination(s): ${p.destinations.join(", ")}`,
    `Length of trip: ${p.lengthOfTrip} day(s)`,
  ];
  if (p.arrivalAirport) lines.push(`Arrival airport: ${p.arrivalAirport}`);
  if (p.timeOfArrival) lines.push(`Arrival time (local, day 1): ${p.timeOfArrival}`);
  if (p.departureAirport) lines.push(`Departure airport: ${p.departureAirport}`);
  if (p.timeOfDeparture)
    lines.push(`Departure time (local, day ${p.lengthOfTrip}): ${p.timeOfDeparture}`);
  return lines;
};

const whenGuidance = (p) => {
  const lines = [];
  if (p.travelMonth) {
    const when = `${p.monthPart ? `${p.monthPart} ` : ""}${MONTHS[p.travelMonth - 1]}`;
    lines.push(
      `They are travelling in ${when}. Plan for the weather, seasonal events and crowds at that time, and work around closures and peak periods such as New Year (around 29 Dec to 3 Jan), Golden Week (late April to early May) and Obon (mid August) if the dates fall near them.`
    );
  } else {
    lines.push(
      "The travel dates are not known: don't give date-specific advice about weather, seasonal events or closures."
    );
  }
  if (p.cherryBlossom) {
    lines.push(
      "They want to see cherry blossoms: include good viewing spots in the days, and mention in a tip that peak bloom dates vary from year to year."
    );
  }
  if (p.autumnLeaves) {
    lines.push(
      "They want to see autumn leaves: include good viewing spots in the days, and mention in a tip that peak colour dates vary from year to year."
    );
  }
  return lines;
};

const whoGuidance = (p) => {
  const lines = [];
  const size = p.groupSize ? ` (${p.groupSize} people)` : "";
  switch (p.groupType) {
    case "solo":
      lines.push(`Travelling solo${size}: include places that are easy and enjoyable to visit alone.`);
      break;
    case "couple":
      lines.push(`Travelling as a couple${size}: include some romantic or relaxed spots.`);
      break;
    case "friends":
      lines.push(`Travelling with friends${size}: include lively, social activities.`);
      break;
    case "family": {
      const ages = p.kidsAges?.length
        ? ` with children aged ${p.kidsAges.map((a) => KIDS_AGE_LABELS[a]).join(", ")}`
        : " with children";
      lines.push(
        `A family${ages}${size}: choose kid-friendly places suited to those ages, keep travel between places short, build in breaks, and end the day earlier for young children.`
      );
      break;
    }
    case "older":
      lines.push(
        `Travelling with older people${size}: keep the pace gentle, prefer places with seating and rest stops, and avoid long climbs.`
      );
      break;
    default:
      if (p.groupSize) lines.push(`Group size: ${p.groupSize} people.`);
  }
  if (p.limitWalking) {
    lines.push(
      "Keep walking and stairs to a minimum: prefer step-free places and stations, keep walks between places short, avoid steep or long hikes, and suggest a taxi where it saves a long walk or awkward transfer."
    );
  }
  return lines;
};

const PACE_GUIDANCE = {
  relaxed:
    "Pace: relaxed. About 1-2 main activities a day: usually 1 item per slot, with time to rest.",
  balanced: "Pace: balanced. Usually 2 items per slot.",
  packed: "Pace: packed. Usually 3-4 items per slot, making the most of each day.",
};

const whatGuidance = (p) => {
  const lines = [];
  if (p.interests?.length) {
    const labels = p.interests.map((i) =>
      i === "other"
        ? p.otherInterest
          ? `other: ${quote(p.otherInterest)}`
          : null
        : INTEREST_LABELS[i]
    ).filter(Boolean);
    if (labels.length) {
      lines.push(`Lean the itinerary towards these interests: ${labels.join("; ")}.`);
    }
  }
  lines.push(PACE_GUIDANCE[p.pace ?? "balanced"]);

  if (p.diet === "vegetarian") {
    lines.push(
      "They are vegetarian: every food recommendation must have vegetarian options (note that dashi fish stock is common in Japanese dishes)."
    );
  } else if (p.diet === "halal") {
    lines.push(
      "They eat halal: food recommendations must be halal-certified or Muslim-friendly, and a tip should cover finding halal food and prayer rooms."
    );
  } else if (p.diet === "allergies") {
    const what = p.allergies ? `: ${quote(p.allergies)}` : "";
    lines.push(
      `They have food allergies${what}. Food recommendations must take this into account, and include a tip about allergies, such as carrying an allergy card written in Japanese.`
    );
  }

  if (p.disney && p.disney !== "none") {
    const parks = {
      disneyland: "a full day at Tokyo Disneyland",
      disneysea: "a full day at Tokyo DisneySea",
      both: "a full day at Tokyo Disneyland and a full day at Tokyo DisneySea (if the trip is too short for both, one day at whichever park suits them better)",
    }[p.disney];
    lines.push(
      `Include ${parks}. Tokyo Disney Resort is in Urayasu, Chiba, next to Tokyo: set that day's prefecture to the chosen destination they would stay in (Chiba or Tokyo if chosen, otherwise the nearest chosen destination within about an hour). If no chosen destination is that close, don't schedule it and suggest it in a tip instead.`
    );
  }
  if (p.usj) {
    lines.push(
      "Include a full day at Universal Studios Japan in Osaka: set that day's prefecture to Osaka if chosen, otherwise the nearest chosen destination within about an hour (e.g. Kyoto, Nara or Hyogo) as a day trip. If no chosen destination is that close, don't schedule it and suggest it in a tip instead."
    );
  }
  return lines;
};

const transportGuidance = (p) => {
  if (p.transport === "pass") {
    const pass = p.railPass ? `the ${quote(p.railPass)} rail pass` : "a rail pass";
    const lines = [
      `They will use ${pass}. Build the travel days around what it covers and its limits (area, eligible trains, validity period), and say in a tip which journeys it covers and which need separate tickets.`,
    ];
    if (!p.railPass) lines.push("Recommend which rail pass fits this route in the tips.");
    return lines;
  }
  if (p.transport === "ic") {
    return [
      "They will pay as they go with an IC card (e.g. Suica or ICOCA). In the tips, recommend how to get around and which tickets to buy for longer journeys such as the Shinkansen.",
    ];
  }
  if (p.transport === "suggest") {
    return [
      "They want transport advice: in the tips, recommend the best options for this route, including whether any rail pass is worth it compared with an IC card and individual tickets.",
    ];
  }
  return [];
};

export const buildPrompt = (profile) => {
  const bullets = (lines) => lines.map((l) => `- ${l}`).join("\n");
  const preferences = [
    ...whenGuidance(profile),
    ...whoGuidance(profile),
    ...whatGuidance(profile),
    ...transportGuidance(profile),
  ];

  return `You are planning a travel itinerary in Japan.

Trip details:
${bullets(tripDetails(profile))}

Traveller preferences:
${bullets(preferences)}

Write the itinerary as JSON matching the response schema:
- "overview": 2-4 sentences summarising the trip.
- "days": exactly ${profile.lengthOfTrip} day object(s), dayNumber 1 to ${profile.lengthOfTrip} in order.
- Each day's "prefecture" must be exactly one of: ${profile.destinations.join(", ")}. Group days by destination so the traveller isn't moving back and forth, and include every destination if the trip is long enough.
- Each day has "slots" for "morning", "afternoon" and "evening", in that order. Each slot names the "area" it takes place in and lists 1 to 4 "items" (a "place" and a short "note").
- Keep travel realistic: places in a slot should be near each other, and account for the travel time when moving between areas or cities (for example by Shinkansen).
- If an arrival time is given, day 1 starts after landing and getting from the arrival airport into the city; leave out slots that end before then. If a departure time is given, the last day must leave enough time to reach the departure airport (about 2-3 hours before the flight); leave out slots after that.
- "tips": a few practical tips (transport, passes, etiquette, food) for these destinations and preferences.
- Do not include any IDs or fields that are not in the schema.`;
};
