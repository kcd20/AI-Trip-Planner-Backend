import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { isPeriodFullOfUserPlaces, mergeRefinedDay, userAddedItems } from "../lib/refine.js";
import { validateRefineRequest } from "../lib/schemas.js";
import { postRefineTrip } from "../controllers/refine.controller.js";

const gen = (id, place) => ({ id, place, note: `About ${place}.`, userAdded: false });
const mine = (id, place, note = "") => ({ id, place, note, userAdded: true });

const day = () => ({
  id: "d2",
  dayNumber: 2,
  prefecture: "Kyoto",
  title: "Temples",
  slots: [
    {
      id: "d2-morning",
      period: "morning",
      area: "Higashiyama",
      items: [gen("g1", "Kiyomizu-dera"), mine("u1", "My cafe", "Great coffee"), gen("g2", "Sannenzaka")],
    },
    {
      id: "d2-evening",
      period: "evening",
      area: "Gion",
      items: [mine("u2", "Friend's bar"), gen("g3", "Hanamikoji")],
    },
  ],
});

// Predictable ids for Gemini's new items.
const ids = () => {
  let n = 0;
  return () => `new${++n}`;
};

const suggestion = (...places) =>
  places.map((place) => ({ place, note: `Visit ${place}.`, station: `${place} Station` }));

describe("mergeRefinedDay: one period", () => {
  test("keeps the user's place at its old index with all its fields", () => {
    const result = mergeRefinedDay({
      day: day(),
      period: "morning",
      generated: { area: "Arashiyama", travel: "JR Sagano Line, 15 min.", items: suggestion("Bamboo Grove", "Tenryu-ji") },
      newId: ids(),
    });
    const morning = result.slots[0];
    assert.deepEqual(morning, {
      id: "d2-morning",
      period: "morning",
      area: "Arashiyama",
      travel: "JR Sagano Line, 15 min.",
      items: [
        { id: "new1", place: "Bamboo Grove", note: "Visit Bamboo Grove.", station: "Bamboo Grove Station", userAdded: false },
        { id: "u1", place: "My cafe", note: "Great coffee", userAdded: true },
        { id: "new2", place: "Tenryu-ji", note: "Visit Tenryu-ji.", station: "Tenryu-ji Station", userAdded: false },
      ],
    });
  });

  test("clamps the old index to the end of the new slot", () => {
    const d = day();
    d.slots[0].items = [gen("g1", "A"), gen("g2", "B"), gen("g4", "C"), mine("u1", "Mine")];
    const result = mergeRefinedDay({
      day: d,
      period: "morning",
      generated: { area: "X", items: suggestion("New") },
      newId: ids(),
    });
    assert.deepEqual(result.slots[0].items.map((i) => i.id), ["new1", "u1"]);
  });

  test("leaves every other slot and the day's own fields exactly as they were", () => {
    const original = day();
    const result = mergeRefinedDay({
      day: original,
      period: "morning",
      generated: { area: "Arashiyama", items: suggestion("Bamboo Grove") },
      newId: ids(),
    });
    assert.equal(result.slots[1], original.slots[1]);
    assert.deepEqual(result.slots[1], day().slots[1]);
    const { slots, ...rest } = result;
    const { slots: _, ...originalRest } = day();
    assert.deepEqual(rest, originalRest);
  });

  test("adds a period the day doesn't have yet, in order", () => {
    const result = mergeRefinedDay({
      day: day(),
      period: "afternoon",
      generated: { area: "Fushimi", items: suggestion("Fushimi Inari") },
      newId: ids(),
    });
    assert.deepEqual(result.slots.map((s) => s.id), ["d2-morning", "d2-afternoon", "d2-evening"]);
    assert.equal(result.slots[1].area, "Fushimi");
  });

  test("trims Gemini's items from the end when the slot would exceed 4", () => {
    const d = day();
    d.slots[1].items = [mine("u2", "Bar"), gen("g3", "X"), mine("u3", "Shop")];
    const result = mergeRefinedDay({
      day: d,
      period: "evening",
      generated: { area: "Gion", items: suggestion("A", "B", "C", "D") },
      newId: ids(),
    });
    // u2 back at 0, u3 back at 2; then D and C (Gemini's, from the end) dropped.
    assert.deepEqual(result.slots[1].items.map((i) => i.id), ["u2", "new1", "u3", "new2"]);
  });
});

describe("mergeRefinedDay: duplicates of the user's places", () => {
  test("drops Gemini items named like one of the user's kept places", () => {
    const result = mergeRefinedDay({
      day: day(),
      generated: {
        prefecture: "Kyoto",
        title: "Again",
        slots: [
          { period: "morning", area: "A", items: suggestion("my cafe ", "Bamboo Grove") },
          { period: "evening", area: "Gion", items: suggestion("Friend's Bar", "Hanamikoji") },
        ],
      },
      newId: ids(),
    });
    assert.deepEqual(
      result.slots.map((s) => s.items.map((i) => i.place)),
      [["Bamboo Grove", "My cafe"], ["Friend's bar", "Hanamikoji"]]
    );
  });
});

describe("mergeRefinedDay: dayTrip", () => {
  test("whole day takes dayTrip from Gemini, or drops it when Gemini leaves it out", () => {
    const slots = [{ period: "morning", area: "Nara Park", travel: "JR Nara Line, 45 min.", items: suggestion("Todai-ji") }];
    const trip = mergeRefinedDay({ day: day(), generated: { prefecture: "Kyoto", title: "Nara", dayTrip: "Nara", slots }, newId: ids() });
    assert.equal(trip.dayTrip, "Nara");
    const back = mergeRefinedDay({ day: { ...day(), dayTrip: "Nara" }, generated: { prefecture: "Kyoto", title: "Kyoto", slots }, newId: ids() });
    assert.equal("dayTrip" in back, false);
  });

  test("one period keeps the day's dayTrip", () => {
    const result = mergeRefinedDay({
      day: { ...day(), dayTrip: "Nara" },
      period: "afternoon",
      generated: { area: "Naramachi", travel: "Walk, 10 min.", items: suggestion("Gangoji") },
      newId: ids(),
    });
    assert.equal(result.dayTrip, "Nara");
    assert.equal(result.slots[1].travel, "Walk, 10 min.");
  });
});

describe("mergeRefinedDay: whole day", () => {
  test("keeps id and dayNumber, takes Gemini's prefecture, title and slots, and restores the user's places", () => {
    const result = mergeRefinedDay({
      day: day(),
      generated: {
        prefecture: "Kyoto",
        title: "Arashiyama day",
        slots: [
          { period: "morning", area: "Arashiyama", items: suggestion("Bamboo Grove", "Tenryu-ji") },
          { period: "afternoon", area: "Sagano", items: suggestion("Okochi Sanso") },
          { period: "evening", area: "Pontocho", items: suggestion("Pontocho Alley") },
        ],
      },
      newId: ids(),
    });
    assert.equal(result.id, "d2");
    assert.equal(result.dayNumber, 2);
    assert.equal(result.title, "Arashiyama day");
    assert.deepEqual(
      result.slots.map((s) => [s.id, s.area, s.items.map((i) => i.id)]),
      [
        ["d2-morning", "Arashiyama", ["new1", "u1", "new2"]],
        ["d2-afternoon", "Sagano", ["new3"]],
        ["d2-evening", "Pontocho", ["u2", "new4"]],
      ]
    );
    assert.deepEqual(result.slots[0].items[1], mine("u1", "My cafe", "Great coffee"));
    assert.ok(result.slots.flatMap((s) => s.items).filter((i) => i.id.startsWith("new")).every((i) => i.userAdded === false));
  });

  test("creates a slot with area \"\" when Gemini leaves out a period that had the user's places", () => {
    const result = mergeRefinedDay({
      day: day(),
      generated: {
        prefecture: "Kyoto",
        title: "Morning only",
        slots: [{ period: "morning", area: "Arashiyama", items: suggestion("Bamboo Grove") }],
      },
      newId: ids(),
    });
    assert.deepEqual(result.slots[1], {
      id: "d2-evening",
      period: "evening",
      area: "",
      items: [mine("u2", "Friend's bar")],
    });
  });
});

describe("full period check", () => {
  const fullMorning = () => {
    const d = day();
    d.slots[0].items = [mine("a", "A"), mine("b", "B"), mine("c", "C"), mine("e", "E")];
    return d;
  };

  test("isPeriodFullOfUserPlaces is true only when all 4 places are the user's", () => {
    assert.equal(isPeriodFullOfUserPlaces(fullMorning(), "morning"), true);
    assert.equal(isPeriodFullOfUserPlaces(fullMorning(), "evening"), false);
    assert.equal(isPeriodFullOfUserPlaces(day(), "morning"), false);
    assert.equal(isPeriodFullOfUserPlaces(day(), "afternoon"), false);
  });

  test("POST /generate/refine returns 400 before calling Gemini", async () => {
    const d = fullMorning();
    const body = {
      profile: { destinations: ["Tokyo", "Kyoto"], lengthOfTrip: 2 },
      itinerary: {
        overview: "Two days.",
        days: [{ ...d, id: "d1", dayNumber: 1, prefecture: "Tokyo", slots: [] }, d],
        tips: [],
      },
      dayId: "d2",
      period: "morning",
    };
    let status, json;
    const res = { status(s) { status = s; return this; }, json(j) { json = j; } };
    await postRefineTrip({ body }, res);
    assert.equal(status, 400);
    assert.deepEqual(json, { error: "That part of the day is already full of your own places." });
  });
});

describe("userAddedItems", () => {
  test("lists the user's places in the replaced part with their position", () => {
    assert.deepEqual(userAddedItems(day(), "evening"), [
      { period: "evening", index: 0, item: mine("u2", "Friend's bar") },
    ]);
    assert.deepEqual(userAddedItems(day()).map((k) => k.item.id), ["u1", "u2"]);
  });
});

describe("validateRefineRequest", () => {
  const body = (extra) => ({
    profile: { destinations: ["Tokyo", "Kyoto"], lengthOfTrip: 2 },
    itinerary: {
      overview: "Two days.",
      days: [{ ...day(), id: "d1", dayNumber: 1, prefecture: "Tokyo" }, day()],
      tips: [],
    },
    dayId: "d2",
    ...extra,
  });

  test("accepts a whole-day request and returns the day", () => {
    const result = validateRefineRequest(body({ request: "  more food  " }));
    assert.equal(result.details, undefined, result.details?.join("; "));
    assert.equal(result.day.id, "d2");
    assert.equal(result.period, undefined);
    assert.equal(result.request, "more food");
  });

  test("rejects an unknown dayId, a bad period and a too-long request", () => {
    assert.deepEqual(validateRefineRequest(body({ dayId: "d9" })).details, [
      "dayId: no day with this id in the itinerary",
    ]);
    assert.match(validateRefineRequest(body({ period: "night" })).details.join(), /^period:/);
    assert.match(validateRefineRequest(body({ request: "x".repeat(301) })).details.join(), /^request:/);
    assert.match(validateRefineRequest(body({ dayId: undefined })).details.join(), /^dayId:/);
  });

  test("still validates the trip itself", () => {
    const { details } = validateRefineRequest(body({ profile: { destinations: ["Tokyo", "Kyoto"], lengthOfTrip: 3 } }));
    assert.deepEqual(details, ["itinerary: expected 3 day(s), got 2"]);
  });
});
