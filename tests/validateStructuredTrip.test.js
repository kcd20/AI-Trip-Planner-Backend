import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { generatedItinerarySchema, validateStructuredTrip } from "../lib/schemas.js";

const profile = { destinations: ["Tokyo", "Kyoto"], lengthOfTrip: 2 };

const item = (id, extra) => ({
  id,
  place: "Senso-ji Temple",
  note: "Walk through Kaminarimon to the main hall.",
  userAdded: false,
  ...extra,
});

const day = (n, prefecture, slots) => ({
  id: `d${n}`,
  dayNumber: n,
  prefecture,
  title: "A day out",
  slots: slots ?? [
    { id: `d${n}-morning`, period: "morning", area: "Asakusa", items: [item(`i${n}a`)] },
    { id: `d${n}-evening`, period: "evening", area: "Ueno", items: [item(`i${n}b`)] },
  ],
});

const itinerary = (days) => ({
  overview: "Two days in Tokyo and Kyoto.",
  days: days ?? [day(1, "Tokyo"), day(2, "Kyoto")],
  tips: [{ title: "Transport", text: "Get an IC card." }],
});

const assertValid = (body) => {
  const result = validateStructuredTrip(body);
  assert.equal(result.details, undefined, result.details?.join("; "));
  return result;
};

describe("validateStructuredTrip", () => {
  test("a valid { profile, itinerary } passes and returns the parsed values", () => {
    const result = assertValid({ profile: { ...profile, lengthOfTrip: "2" }, itinerary: itinerary() });
    assert.equal(result.profile.lengthOfTrip, 2);
    assert.equal(result.itinerary.days.length, 2);
  });

  test("a mismatched day count fails", () => {
    const result = validateStructuredTrip({
      profile: { ...profile, lengthOfTrip: 3 },
      itinerary: itinerary(),
    });
    assert.deepEqual(result.details, ["itinerary: expected 3 day(s), got 2"]);
  });

  test("a user-added item with a frontend-made id passes", () => {
    const added = item("5f0c6a8e-3c1b-4d7e-9a2f-1b2c3d4e5f60", { userAdded: true });
    const days = [
      day(1, "Tokyo", [{ id: "d1-afternoon", period: "afternoon", area: "Shibuya", items: [added] }]),
      day(2, "Kyoto"),
    ];
    const result = assertValid({ profile, itinerary: itinerary(days) });
    assert.equal(result.itinerary.days[0].slots[0].items[0].userAdded, true);
  });

  test('a place with note "" passes', () => {
    const noNote = item("5f0c6a8e-3c1b-4d7e-9a2f-1b2c3d4e5f61", { note: "", userAdded: true });
    const days = [
      day(1, "Tokyo", [{ id: "d1-morning", period: "morning", area: "Asakusa", items: [noNote] }]),
      day(2, "Kyoto"),
    ];
    const result = assertValid({ profile, itinerary: itinerary(days) });
    assert.equal(result.itinerary.days[0].slots[0].items[0].note, "");
  });

  test('Gemini\'s schema still rejects a place with note ""', () => {
    const result = generatedItinerarySchema.safeParse({
      overview: "One day in Tokyo.",
      days: [{
        dayNumber: 1,
        prefecture: "Tokyo",
        title: "A day out",
        slots: [{
          period: "morning",
          area: "Asakusa",
          travel: "From Ueno, take the Ginza Line to Asakusa, about 5 minutes.",
          items: [{ place: "Senso-ji Temple", note: "", station: "Asakusa (Tokyo Metro Ginza Line)" }],
        }],
      }],
      tips: [],
    });
    assert.equal(result.success, false);
    assert.deepEqual(
      result.error.issues.map((i) => i.path.join(".")),
      ["days.0.slots.0.items.0.note"]
    );
  });

  test('a slot with area "" passes', () => {
    const days = [
      day(1, "Tokyo", [{ id: "d1-morning", period: "morning", area: "", items: [item("x")] }]),
      day(2, "Kyoto"),
    ];
    assertValid({ profile, itinerary: itinerary(days) });
  });

  test("a day with no slots passes", () => {
    assertValid({ profile, itinerary: itinerary([day(1, "Tokyo", []), day(2, "Kyoto")]) });
  });

  test("missing profile and itinerary are both reported", () => {
    const { details } = validateStructuredTrip({});
    assert.ok(details.some((d) => d.startsWith("profile")), details.join("; "));
    assert.ok(details.some((d) => d.startsWith("itinerary")), details.join("; "));
    assert.ok(validateStructuredTrip(undefined).details.length >= 2);
  });

  test("a prefecture outside the destinations fails", () => {
    const { details } = validateStructuredTrip({
      profile,
      itinerary: itinerary([day(1, "Tokyo"), day(2, "Osaka")]),
    });
    assert.deepEqual(details, ['itinerary: days[1].prefecture "Osaka" is not one of the destinations']);
  });
});
