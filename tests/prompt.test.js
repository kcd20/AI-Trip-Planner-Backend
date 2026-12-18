import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { profileSchema } from "../lib/schemas.js";
import { buildPrompt } from "../lib/prompt.js";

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
});
