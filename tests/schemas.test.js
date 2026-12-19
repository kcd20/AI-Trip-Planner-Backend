import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { profileSchema, formatZodIssues } from "../lib/schemas.js";

const base = { destinations: ["Tokyo", "Kyoto"], lengthOfTrip: 5 };

const ok = (extra) => {
  const r = profileSchema.safeParse({ ...base, ...extra });
  assert.ok(r.success, r.success ? "" : formatZodIssues(r.error).join("; "));
  return r.data;
};

// Asserts the profile is rejected and the error names the field.
const fails = (extra, field) => {
  const r = profileSchema.safeParse({ ...base, ...extra });
  assert.equal(r.success, false, `expected ${JSON.stringify(extra)} to be rejected`);
  const messages = formatZodIssues(r.error);
  assert.ok(
    messages.some((m) => m.startsWith(field)),
    `expected an issue for ${field}, got: ${messages.join("; ")}`
  );
};

describe("profileSchema: existing fields", () => {
  test("accepts the minimal profile and coerces lengthOfTrip", () => {
    assert.deepEqual(ok({ lengthOfTrip: "3" }), { ...base, lengthOfTrip: 3 });
  });

  test("still requires destinations and lengthOfTrip", () => {
    fails({ destinations: [] }, "destinations");
    fails({ destinations: undefined }, "destinations");
    fails({ lengthOfTrip: undefined }, "lengthOfTrip");
    fails({ lengthOfTrip: 0 }, "lengthOfTrip");
    fails({ lengthOfTrip: 32 }, "lengthOfTrip");
    fails({ lengthOfTrip: 2.5 }, "lengthOfTrip");
  });

  test("keeps wall-clock times as entered", () => {
    assert.equal(ok({ timeOfArrival: "10:30 am" }).timeOfArrival, "10:30 am");
  });
});

describe("profileSchema: new optional fields", () => {
  const full = {
    travelMonth: 4,
    monthPart: "early",
    cherryBlossom: true,
    autumnLeaves: false,
    groupType: "family",
    groupSize: 4,
    kidsAges: ["under6", "teens"],
    limitWalking: true,
    interests: ["food", "onsen", "other"],
    otherInterest: "Sumo",
    pace: "relaxed",
    diet: "allergies",
    allergies: "Peanuts, shellfish",
    disney: "both",
    usj: true,
    dayTrips: true,
    dayTripPicks: ["Nara", "Kamakura"],
    transport: "pass",
    railPass: "JR Kansai Area Pass",
  };

  test("accepts every new field and keeps the values", () => {
    assert.deepEqual(ok(full), { ...base, ...full });
  });

  test("all new fields are optional", () => {
    const data = ok({});
    for (const key of Object.keys(full)) assert.equal(key in data, false, key);
  });

  test("null and empty strings count as not answered", () => {
    const data = ok({
      travelMonth: null,
      pace: null,
      usj: null,
      interests: null,
      otherInterest: "",
      allergies: "   ",
      railPass: null,
    });
    // The keys come back as undefined, which JSON and MongoDB both drop.
    assert.deepEqual(JSON.parse(JSON.stringify(data)), base);
  });

  test("strips unknown keys so older and newer frontends both work", () => {
    const data = ok({ budget: "high", groupType: "solo" });
    assert.equal("budget" in data, false);
    assert.equal(data.groupType, "solo");
  });

  test("travelMonth is an integer 1-12", () => {
    ok({ travelMonth: 1 });
    ok({ travelMonth: 12 });
    fails({ travelMonth: 0 }, "travelMonth");
    fails({ travelMonth: 13 }, "travelMonth");
    fails({ travelMonth: 4.5 }, "travelMonth");
    fails({ travelMonth: "4" }, "travelMonth");
  });

  test("groupSize is an integer 1-50", () => {
    ok({ groupSize: 1 });
    ok({ groupSize: 50 });
    fails({ groupSize: 0 }, "groupSize");
    fails({ groupSize: 51 }, "groupSize");
    fails({ groupSize: 2.5 }, "groupSize");
  });

  test("enums only accept their listed values", () => {
    fails({ monthPart: "start" }, "monthPart");
    fails({ groupType: "business" }, "groupType");
    fails({ pace: "fast" }, "pace");
    fails({ diet: "vegan" }, "diet");
    fails({ disney: "disneyworld" }, "disney");
    fails({ transport: "car" }, "transport");
  });

  test("booleans must be real booleans", () => {
    for (const key of ["cherryBlossom", "autumnLeaves", "limitWalking", "usj"]) {
      ok({ [key]: false });
      fails({ [key]: "true" }, key);
      fails({ [key]: 1 }, key);
    }
  });

  test("kidsAges only allows known ages, without repeats", () => {
    ok({ kidsAges: ["under6", "6to12", "teens"] });
    ok({ kidsAges: [] });
    fails({ kidsAges: ["baby"] }, "kidsAges");
    fails({ kidsAges: ["teens", "teens"] }, "kidsAges");
    fails({ kidsAges: "teens" }, "kidsAges");
  });

  test("interests: known values, at most 3, no repeats", () => {
    ok({ interests: ["popCulture", "themeParks", "nightlife"] });
    fails({ interests: ["food", "art", "nature", "history"] }, "interests");
    fails({ interests: ["food", "food"] }, "interests");
    fails({ interests: ["sports"] }, "interests");
  });

  test("free-text fields are trimmed and length-limited", () => {
    assert.equal(ok({ otherInterest: "  Sumo  " }).otherInterest, "Sumo");
    ok({ otherInterest: "x".repeat(100) });
    fails({ otherInterest: "x".repeat(101) }, "otherInterest");
    ok({ allergies: "x".repeat(200) });
    fails({ allergies: "x".repeat(201) }, "allergies");
    ok({ railPass: "x".repeat(100) });
    fails({ railPass: "x".repeat(101) }, "railPass");
    fails({ railPass: 42 }, "railPass");
  });

  test("dayTrips is a boolean and dayTripPicks a list of up to 3 unique names", () => {
    assert.equal(ok({ dayTrips: false }).dayTrips, false);
    fails({ dayTrips: "yes" }, "dayTrips");
    assert.deepEqual(ok({ dayTrips: true, dayTripPicks: ["  Nara ", "Nikko", "Kamakura"] }).dayTripPicks, ["Nara", "Nikko", "Kamakura"]);
    ok({ dayTripPicks: [] });
    fails({ dayTripPicks: ["Nara", "Nikko", "Kamakura", "Hakone"] }, "dayTripPicks");
    fails({ dayTripPicks: ["Nara", "nara "] }, "dayTripPicks");
    fails({ dayTripPicks: [""] }, "dayTripPicks");
    fails({ dayTripPicks: ["x".repeat(61)] }, "dayTripPicks");
    fails({ dayTripPicks: "Nara" }, "dayTripPicks");
  });
});
