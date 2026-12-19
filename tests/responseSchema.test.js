import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { buildDaySchema, buildResponseSchema, buildSlotSchema } from "../lib/geminiSchemas.js";
import {
  generatedItinerarySchema,
  itinerarySchema,
  profileSchema,
  refinedDaySchema,
  refinedSlotSchema,
} from "../lib/schemas.js";

test("days has no minItems/maxItems, even for a 31-day trip", () => {
  // A day-count constraint on days made Gemini reject 7+ day trips with
  // 400 "too many states for serving"; the count is checked after parsing.
  const profile = profileSchema.parse({ destinations: ["Tokyo", "Kyoto"], lengthOfTrip: 31 });
  const days = buildResponseSchema(profile).properties.days;
  assert.equal(days.type, "array");
  assert.equal("minItems" in days, false);
  assert.equal("maxItems" in days, false);
  // The prefecture enum and slot/item limits stay.
  const day = days.items.properties;
  assert.deepEqual(day.prefecture.enum, ["Tokyo", "Kyoto"]);
  assert.deepEqual([day.slots.minItems, day.slots.maxItems], [1, 3]);
  const slot = day.slots.items.properties;
  assert.deepEqual([slot.items.minItems, slot.items.maxItems], [1, 4]);
});

describe("station, travel and dayTrip", () => {
  const profile = profileSchema.parse({ destinations: ["Kyoto"], lengthOfTrip: 1 });

  test("Gemini schemas: station and travel required, dayTrip optional", () => {
    const day = buildResponseSchema(profile).properties.days.items;
    const slot = day.properties.slots.items;
    const item = slot.properties.items.items;
    assert.ok(item.required.includes("station"));
    assert.ok(slot.required.includes("travel"));
    assert.ok("dayTrip" in day.properties);
    assert.equal(day.required.includes("dayTrip"), false);

    // The refine variants share the same parts.
    const refineSlot = buildSlotSchema({ withPeriod: false });
    assert.ok(refineSlot.required.includes("travel"));
    assert.ok(refineSlot.properties.items.items.required.includes("station"));
    const refineDay = buildDaySchema(profile, { withDayNumber: false });
    assert.ok("dayTrip" in refineDay.properties);
    assert.equal(refineDay.required.includes("dayTrip"), false);
  });

  const generatedDay = (slotExtra = {}, itemExtra = {}, dayExtra = {}) => ({
    dayNumber: 1,
    prefecture: "Kyoto",
    title: "Arashiyama",
    ...dayExtra,
    slots: [{
      period: "morning",
      area: "Arashiyama",
      travel: "From Kyoto Station, take the JR Sagano Line to Saga-Arashiyama, about 15 minutes.",
      ...slotExtra,
      items: [{
        place: "Tenryu-ji",
        note: "Walk the Sogenchi garden.",
        station: "Saga-Arashiyama (JR Sagano Line)",
        ...itemExtra,
      }],
    }],
  });
  const generated = (day) => ({ overview: "One day.", days: [day], tips: [] });
  const stored = (day) => {
    const { slots, ...rest } = day;
    return {
      overview: "One day.",
      tips: [],
      days: [{
        id: "d1",
        ...rest,
        slots: slots.map((s) => ({ id: `d1-${s.period}`, ...s, items: s.items.map((i, n) => ({ id: `i${n}`, userAdded: false, ...i })) })),
      }],
    };
  };
  const issuePaths = (result) => (result.success ? [] : result.error.issues.map((i) => i.path.at(-1)));

  test("generated zod schemas require station and travel, not dayTrip", () => {
    assert.ok(generatedItinerarySchema.safeParse(generated(generatedDay())).success);
    assert.deepEqual(issuePaths(generatedItinerarySchema.safeParse(generated(generatedDay({}, { station: undefined })))), ["station"]);
    assert.deepEqual(issuePaths(generatedItinerarySchema.safeParse(generated(generatedDay({ travel: "" })))), ["travel"]);
    const withTrip = generatedItinerarySchema.safeParse(generated(generatedDay({}, {}, { dayTrip: "Nara" })));
    assert.equal(withTrip.data.days[0].dayTrip, "Nara");
    // Refine output schemas too.
    assert.deepEqual(issuePaths(refinedSlotSchema.safeParse({ area: "A", items: [{ place: "P", note: "N", station: "S" }] })), ["travel"]);
    assert.ok(refinedDaySchema.safeParse({ ...generatedDay(), dayNumber: undefined }).success);
  });

  test("stored zod schema accepts station, travel and dayTrip missing", () => {
    const day = generatedDay({ travel: undefined }, { station: undefined });
    assert.ok(itinerarySchema.safeParse(stored(day)).success);
    const full = itinerarySchema.safeParse(stored(generatedDay({}, {}, { dayTrip: "Nara" })));
    assert.ok(full.success);
    assert.equal(full.data.days[0].slots[0].items[0].station, "Saga-Arashiyama (JR Sagano Line)");
    assert.equal(full.data.days[0].dayTrip, "Nara");
    // Same length limits as the generated side.
    assert.deepEqual(issuePaths(itinerarySchema.safeParse(stored(generatedDay({}, { station: "x".repeat(121) })))), ["station"]);
    assert.deepEqual(issuePaths(itinerarySchema.safeParse(stored(generatedDay({ travel: "x".repeat(301) })))), ["travel"]);
    assert.deepEqual(issuePaths(itinerarySchema.safeParse(stored(generatedDay({}, {}, { dayTrip: "x".repeat(61) })))), ["dayTrip"]);
  });
});
