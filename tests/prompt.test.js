import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { profileSchema } from "../lib/schemas.js";
import { buildPrompt, buildRefinePrompt } from "../lib/prompt.js";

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
    assert.match(p, /walking and stairs to a minimum.*taxi/);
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
    assert.match(yes, /They'd like day trips: .*within about 2 hours by train/);
    assert.match(yes, /about one day trip per 3 to 4 days/);
    assert.doesNotMatch(yes, /don't want day trips/);

    const no = prompt({ dayTrips: false });
    assert.match(no, /They don't want day trips/);
    assert.doesNotMatch(no, /They'd like day trips/);

    const unanswered = prompt({});
    assert.doesNotMatch(unanswered, /They'd like day trips|don't want day trips|picked these day trips/);
  });

  test("day trip picks are quoted, and ignored unless dayTrips is true", () => {
    const p = prompt({ dayTrips: true, dayTripPicks: ["Nara", 'Kamakura "beach"'] });
    assert.match(p, /picked these day trips: "Nara", "Kamakura \\"beach\\""\. Include them first, in this order/);
    // "Nara" is also the dayTrip example in the output rules, so check with another pick.
    assert.doesNotMatch(prompt({ dayTrips: false, dayTripPicks: ["Nikko"] }), /Nikko/);
    assert.doesNotMatch(prompt({ dayTripPicks: ["Nikko"] }), /Nikko/);
  });

  test("short trips get no day trip unless one was picked", () => {
    const short = (extra) =>
      buildPrompt(profileSchema.parse({ destinations: ["Kyoto"], lengthOfTrip: 2, dayTrips: true, ...extra }));
    assert.match(short({}), /only 2 day\(s\): don't plan a day trip/);
    assert.match(short({ dayTripPicks: ["Nara"] }), /plan no day trips other than the ones they picked/);
  });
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
