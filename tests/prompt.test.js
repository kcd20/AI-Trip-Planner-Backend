import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { profileSchema } from "../lib/schemas.js";
import { buildPrompt, buildRefinePrompt, dayTripCount, PLACE_RULES, WEAR_TIP_TITLE, foodTipTitle } from "../lib/prompt.js";

const prompt = (extra) =>
  buildPrompt(
    profileSchema.parse({ destinations: ["Tokyo", "Osaka"], lengthOfTrip: 5, ...extra })
  );

describe("buildPrompt", () => {
  test("without new fields: no date advice, balanced pace, same output rules", () => {
    const p = prompt({});
    assert.match(p, /travel dates are not known/);
    assert.match(p, /Pace: balanced/);
    assert.match(p, /exactly 5 day object\(s\)/);
    assert.match(p, /must be exactly one of: Tokyo, Osaka/);
    assert.doesNotMatch(p, /Disney|Universal Studios|rail pass|allerg/i);
  });

  test("month and part of month", () => {
    const p = prompt({ travelMonth: 8, monthPart: "mid" });
    assert.match(p, /travelling in mid August/);
    assert.match(p, /Obon/);
    assert.doesNotMatch(p, /not known/);
    // monthPart alone isn't a date.
    assert.match(prompt({ monthPart: "late" }), /travel dates are not known/);
  });

  test("seasonal viewing", () => {
    assert.match(prompt({ cherryBlossom: true }), /cherry blossoms.*vary from year to year/);
    assert.match(prompt({ autumnLeaves: true }), /autumn leaves.*vary from year to year/);
    assert.doesNotMatch(prompt({ cherryBlossom: false }), /cherry blossom/);
  });

  test("group, kids' ages and limited walking", () => {
    const p = prompt({ groupType: "family", groupSize: 4, kidsAges: ["under6", "6to12"], limitWalking: true });
    assert.match(p, /family with children aged under 6, 6 to 12 \(4 people\)/);
    assert.match(p, /kid-friendly/);
    assert.match(p, /walking and stairs to a minimum.*suggest a taxi only as a last resort/);
    assert.match(prompt({ groupType: "older" }), /older people/);
  });

  test("interests, including the meaning of other", () => {
    const p = prompt({ interests: ["popCulture", "onsen", "other"], otherInterest: "Sumo" });
    assert.match(p, /anime, manga and pop culture; onsen \(hot springs\); other: "Sumo"/);
    // "other" without a description is left out rather than sent as a bare word.
    assert.match(prompt({ interests: ["food", "other"] }), /interests: food\./);
  });

  test("pace sets items per slot", () => {
    assert.match(prompt({ pace: "relaxed" }), /1-2 main activities a day/);
    assert.match(prompt({ pace: "packed" }), /3-4 items per slot/);
  });

  test("diet and allergies", () => {
    assert.match(prompt({ diet: "vegetarian" }), /vegetarian options/);
    assert.match(prompt({ diet: "halal" }), /halal-certified/);
    const p = prompt({ diet: "allergies", allergies: "peanuts" });
    assert.match(p, /food allergies: "peanuts"/);
    assert.match(p, /allergy card written in Japanese/);
    assert.doesNotMatch(prompt({ diet: "none" }), /vegetarian|halal|allerg/);
  });

  test("Disney and USJ days", () => {
    assert.match(prompt({ disney: "disneysea" }), /full day at Tokyo DisneySea/);
    assert.match(prompt({ disney: "both" }), /Tokyo Disneyland and a full day at Tokyo DisneySea/);
    assert.doesNotMatch(prompt({ disney: "none" }), /Disney/);
    assert.match(prompt({ usj: true }), /Universal Studios Japan/);
    assert.doesNotMatch(prompt({ usj: false }), /Universal Studios/);
  });

  test("transport choices", () => {
    assert.match(
      prompt({ transport: "pass", railPass: "JR Kansai Area Pass" }),
      /the "JR Kansai Area Pass" rail pass.*limits/
    );
    assert.match(prompt({ transport: "pass" }), /Recommend which rail pass fits/);
    assert.match(prompt({ transport: "ic" }), /IC card.*tips/);
    assert.match(prompt({ transport: "suggest" }), /whether any rail pass is worth it/);
  });

  test("specific places, stations and travel are asked for", () => {
    const p = prompt({});
    assert.match(p, /specific, real, named place/);
    assert.match(p, /"station" is the nearest train or subway station/);
    assert.match(p, /"travel" is one sentence/);
    assert.match(p, /Stations and lines must be real and correct/);
  });

  test("day trips: lines for true, a no-day-trips line for false, nothing when unanswered", () => {
    const yes = prompt({ dayTrips: true });
    assert.match(yes, /They'd like day trips to places reachable within about 2 hours by train/);
    assert.match(yes, /Plan exactly 1 day trip \(no more, no fewer\), spread out across the trip, not on the first or last day\./);
    assert.doesNotMatch(yes, /about one day trip per 3 to 4 days/);
    assert.doesNotMatch(yes, /don't want day trips/);

    const no = prompt({ dayTrips: false });
    assert.match(no, /They don't want day trips: spend every day in the chosen destinations and leave "dayTrip" out\./);
    assert.doesNotMatch(no, /They'd like day trips|Plan exactly/);

    const unanswered = prompt({});
    assert.doesNotMatch(unanswered, /They'd like day trips|don't want day trips|They picked|Plan exactly/);
  });

  test("day trip picks are quoted, and ignored unless dayTrips is true", () => {
    const p = prompt({ dayTrips: true, dayTripPicks: ["Nikko", 'Kamakura "beach"'] });
    assert.match(p, /They picked: "Nikko", "Kamakura \\"beach\\""\./);
    assert.doesNotMatch(prompt({ dayTrips: false, dayTripPicks: ["Nikko"] }), /Nikko/);
    assert.doesNotMatch(prompt({ dayTripPicks: ["Nikko"] }), /Nikko/);
  });

  const tripOf = (lengthOfTrip, extra) =>
    buildPrompt(profileSchema.parse({ destinations: ["Osaka"], lengthOfTrip, dayTrips: true, ...extra }));

  test("3 days with two picks: exactly 1 day trip, the first pick, and the other in a tip", () => {
    const p = tripOf(3, { dayTripPicks: ["Nara", "Himeji Castle"] });
    assert.match(p, /Plan exactly 1 day trip \(no more, no fewer\), spread out across the trip\. Set "dayTrip" on exactly that day; every other day stays in the chosen destinations\./);
    assert.match(p, /They picked: "Nara", "Himeji Castle"\. Use their picks first, in this order, for the day trip: "Nara"\./);
    assert.match(p, /"Himeji Castle" didn't fit: mention it in a tip, suggesting it as an alternative\./);
    assert.doesNotMatch(p, /Fill any remaining day trips/);
  });

  test("fewer picks than day trips: the rest are Gemini's choice", () => {
    const p = tripOf(14, { dayTripPicks: ["Nara", "Hakone"] });
    assert.match(p, /Plan exactly 3 day trips/);
    assert.match(p, /for these 3 day trips: "Nara", "Hakone"\. Fill any remaining day trips with your own choices\./);
    assert.doesNotMatch(p, /didn't fit/);
  });

  test("31 days with no picks: exactly 7 day trips", () => {
    assert.match(tripOf(31, {}), /Plan exactly 7 day trips \(no more, no fewer\), spread out across the trip, not on the first or last day\. Set "dayTrip" on exactly those 7 days;/);
  });

  test("short trips: none without picks, one with", () => {
    assert.match(tripOf(2, {}), /This trip is too short for a day trip: don't plan one\./);
    assert.doesNotMatch(tripOf(2, {}), /Plan exactly/);
    const picked = tripOf(1, { dayTripPicks: ["Nara", "Kobe"] });
    assert.match(picked, /Plan exactly 1 day trip/);
    assert.match(picked, /"Kobe" didn't fit/);
  });

  test("the station rule is in PLACE_RULES and the prompt", () => {
    const rule = PLACE_RULES.find((r) => r.includes("never a station"));
    assert.ok(rule);
    assert.match(rule, /Kamakura Kokomae railway crossing/);
    assert.ok(prompt({}).includes(rule));
  });
});

describe("a food stop in every slot", () => {
  const rule = () => PLACE_RULES.find((r) => r.includes("food stop"));

  test("is in PLACE_RULES, so both the generate and refine prompts get it", () => {
    assert.match(rule(), /Every slot \(morning, afternoon and evening\) includes at least one food stop/);
    assert.match(rule(), /doesn't have to be a full meal.*popular local snack or street-food spot counts/);
    assert.match(rule(), /note says what to order/);
    assert.match(rule(), /Mornings need one too: a breakfast spot, a morning market, a café or a bakery/);
    assert.ok(prompt({}).includes(rule()));
  });

  test("every pace leaves room for it", () => {
    assert.match(prompt({ pace: "relaxed" }), /usually 1 sight plus a food stop per slot/);
    assert.match(prompt({ pace: "balanced" }), /2-3 items per slot, one of them a food stop/);
    assert.match(prompt({ pace: "packed" }), /3-4 items per slot, one of them a food stop/);
    assert.doesNotMatch(prompt({ pace: "relaxed" }), /usually 1 item per slot/);
  });
});

describe("public transport over taxis", () => {
  const rule = () => PLACE_RULES.find((r) => r.includes("Don't suggest taxis"));

  test("is in PLACE_RULES, so both the generate and refine prompts get it", () => {
    assert.match(rule(), /public transport \(train, subway, bus, tram, ferry or ropeway\)/);
    assert.match(rule(), /unless there is no reasonable public transport/);
    assert.ok(prompt({}).includes(rule()));
  });

  test("limited walking still prefers public transport, with a taxi as a last resort", () => {
    const p = prompt({ limitWalking: true });
    assert.match(p, /stations with lifts and buses that stop close by/);
    assert.doesNotMatch(p, /suggest a taxi where it saves/);
  });
});

describe("What to eat tips", () => {
  test("one per destination, with exact titles", () => {
    const p = buildPrompt(profileSchema.parse({ destinations: ["Tokyo", "Osaka", "Hokkaido"], lengthOfTrip: 7 }));
    assert.equal(foodTipTitle("Osaka"), "What to eat in Osaka");
    assert.match(
      p,
      /For each destination, one tip titled exactly as follows: "What to eat in Tokyo", "What to eat in Osaka", "What to eat in Hokkaido"\./
    );
    assert.match(p, /3 to 5 dishes, snacks or sweets/);
    assert.match(p, /Follow their dietary needs here too/);
  });

  test("the refine prompt doesn't ask for them (refine returns no tips)", () => {
    const profile = profileSchema.parse({ destinations: ["Kyoto"], lengthOfTrip: 1 });
    const day = { id: "d1", dayNumber: 1, prefecture: "Kyoto", title: "t", slots: [] };
    const p = buildRefinePrompt({ profile, itinerary: { overview: "o", days: [day], tips: [] }, day, kept: [] });
    assert.doesNotMatch(p, /What to eat in/);
  });
});

describe("What to wear tip", () => {
  test("the generate prompt always asks for it, with the basics", () => {
    const p = prompt({});
    assert.equal(WEAR_TIP_TITLE, "What to wear");
    assert.match(p, /One tip must be titled exactly "What to wear", in 2 or 3 sentences\./);
    assert.match(p, /easy to slip off/);
    assert.match(p, /clean socks without holes/);
    assert.match(p, /shoulders and knees/);
  });

  test("with travelMonth: weather-specific clothing for that month", () => {
    const p = buildPrompt(profileSchema.parse({ destinations: ["Hokkaido", "Okinawa"], lengthOfTrip: 5, travelMonth: 1 }));
    assert.match(p, /specific clothing for the weather in Hokkaido, Okinawa in January/);
    assert.match(p, /tsuyu/);
    assert.match(p, /differs a lot/);
    assert.doesNotMatch(p, /keep it general/);
  });

  test("without travelMonth: general, no weather advice", () => {
    const p = prompt({});
    const rule = p.split("\n").find((l) => l.includes('"What to wear"'));
    assert.match(rule, /don't mention weather, temperatures or seasons/);
    assert.match(rule, /layers and comfortable walking shoes/);
    assert.doesNotMatch(rule, /clothing for the weather|tsuyu|typhoon|snow|humid/);
  });

  test("adds what their plans need", () => {
    const p = prompt({ interests: ["onsen", "nature"], usj: true });
    assert.match(p, /onsen \(swimsuits are not allowed/);
    assert.match(p, /hiking \(proper walking or hiking shoes\)/);
    assert.match(p, /theme parks \(comfortable shoes/);
  });

  test("the refine prompt doesn't ask for it (refine returns no tips)", () => {
    const profile = profileSchema.parse({ destinations: ["Kyoto"], lengthOfTrip: 1 });
    const day = { id: "d1", dayNumber: 1, prefecture: "Kyoto", title: "t", slots: [] };
    const p = buildRefinePrompt({ profile, itinerary: { overview: "o", days: [day], tips: [] }, day, kept: [] });
    assert.doesNotMatch(p, /What to wear/);
  });
});

describe("dayTripCount", () => {
  const cases = [
    [1, 0, 0], [1, 1, 1], [2, 0, 0], [2, 3, 1],
    [3, 0, 1], [3, 2, 1],
    [7, 0, 1], [7, 3, 2],
    [14, 0, 3], [14, 2, 3], [14, 3, 3],
    [31, 0, 7], [31, 3, 7],
  ];
  for (const [days, picks, expected] of cases) {
    test(`${days} day(s), ${picks} pick(s) → ${expected}`, () => {
      assert.equal(dayTripCount(days, picks), expected);
    });
  }
});

describe("buildRefinePrompt", () => {
  const profile = profileSchema.parse({ destinations: ["Kyoto"], lengthOfTrip: 2, dayTrips: true });
  const slot = (period, place, extra = {}) => ({
    id: `d2-${period}`, period, area: "Gion", travel: "Walk, 5 minutes.",
    items: [{ id: place, place, note: "n", station: "Gion-Shijo (Keihan Line)", userAdded: false, ...extra }],
  });
  const day1 = { id: "d1", dayNumber: 1, prefecture: "Kyoto", title: "Nara day", dayTrip: "Nara", slots: [slot("morning", "Todai-ji")] };
  const day2 = { id: "d2", dayNumber: 2, prefecture: "Kyoto", title: "Gion", slots: [slot("morning", "Yasaka Shrine"), slot("evening", "My bar", { userAdded: true })] };
  const itinerary = { overview: "o", days: [day1, day2], tips: [] };
  const refine = (extra) => buildRefinePrompt({ profile, itinerary, day: day2, kept: [], ...extra });

  test("shares the place, station and travel rules and the day-trip preferences", () => {
    const p = refine({});
    assert.match(p, /specific, real, named place/);
    assert.match(p, /"travel" is one sentence/);
    assert.match(p, /They'd like day trips/);
    assert.match(p, /Day 1, Kyoto \(day trip to "Nara"\)/);
    assert.ok(p.includes(PLACE_RULES.find((r) => r.includes("never a station"))));
  });

  test("no day-trip count or picks: those are about the whole trip", () => {
    const picky = profileSchema.parse({ destinations: ["Kyoto"], lengthOfTrip: 14, dayTrips: true, dayTripPicks: ["Nikko"] });
    const p = buildRefinePrompt({ profile: picky, itinerary, day: day2, kept: [] });
    assert.match(p, /They'd like day trips to places reachable within about 2 hours by train/);
    assert.doesNotMatch(p, /Plan exactly|day trips?, spread out|too short for a day trip|They picked|Nikko/);
  });

  test("whole day: may become a day trip or stop being one", () => {
    assert.match(refine({}), /make this day a day trip, or to stop it being one/);
    assert.match(refine({}), /"dayTrip": only on a day spent on a day trip/);
  });

  test("one period: shows the rest of the day and its travel", () => {
    const p = refine({ period: "morning" });
    assert.match(p, /The rest of day 2, which stays as it is:/);
    assert.match(p, /"My bar"/);
    assert.match(p, /its "travel" starts from the previous part of the day/);
    assert.doesNotMatch(p, /make this day a day trip/);
  });
});
