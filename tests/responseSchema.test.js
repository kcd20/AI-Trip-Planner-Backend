import { test } from "node:test";
import assert from "node:assert/strict";
import { buildResponseSchema } from "../controllers/generate.controller.js";
import { profileSchema } from "../lib/schemas.js";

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
