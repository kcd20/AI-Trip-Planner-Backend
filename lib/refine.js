// Merging a Gemini-refined day or slot back into the saved day, keeping the
// places the user added themselves. Pure functions; no Gemini calls here.
import { randomUUID } from "crypto";
import { PERIODS } from "./schemas.js";

export const MAX_ITEMS_PER_SLOT = 4;

// The user's own places in the part being replaced (one period, or the whole
// day when period is undefined), with where they were.
export const userAddedItems = (day, period) =>
  day.slots
    .filter((slot) => period === undefined || slot.period === period)
    .flatMap((slot) =>
      slot.items.flatMap((item, index) =>
        item.userAdded ? [{ period: slot.period, index, item }] : []
      )
    );

// True when the user's own places already fill that period, so there's no
// room for anything Gemini suggests.
export const isPeriodFullOfUserPlaces = (day, period) =>
  userAddedItems(day, period).length >= MAX_ITEMS_PER_SLOT;

const samePlace = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// A new slot from Gemini's items, minus any that repeat one of the user's
// kept places by name.
const newSlot = (dayId, period, area, items, kept, newId) => ({
  id: `${dayId}-${period}`,
  period,
  area,
  items: items
    .filter(({ place }) => !kept.some((k) => samePlace(k.item.place, place)))
    .map(({ place, note }) => ({ id: newId(), place, note, userAdded: false })),
});

// Slots sorted into morning, afternoon, evening order.
const inPeriodOrder = (slots) =>
  [...slots].sort((a, b) => PERIODS.indexOf(a.period) - PERIODS.indexOf(b.period));

// Puts the kept user places back at their old index (clamped to the end) in
// the slot of the same period, creating it with area "" if needed, then trims
// Gemini's items from the end of any slot over the limit.
const restoreUserItems = (slots, kept, dayId) => {
  const result = slots.map((slot) => ({ ...slot, items: [...slot.items] }));
  const keptItems = new Set(kept.map((k) => k.item));

  for (const { period, index, item } of [...kept].sort((a, b) => a.index - b.index)) {
    let slot = result.find((s) => s.period === period);
    if (!slot) {
      slot = { id: `${dayId}-${period}`, period, area: "", items: [] };
      result.push(slot);
    }
    slot.items.splice(Math.min(index, slot.items.length), 0, item);
  }

  for (const slot of result) {
    for (let i = slot.items.length - 1; slot.items.length > MAX_ITEMS_PER_SLOT && i >= 0; i--) {
      if (!keptItems.has(slot.items[i])) slot.items.splice(i, 1);
    }
  }
  return inPeriodOrder(result);
};

// Builds the updated day.
// - Whole day (period undefined): generated is { prefecture, title, slots }.
// - One period: generated is { area, items } for that period; every other
//   slot stays exactly as it was.
// The day keeps its id and dayNumber; new items get fresh ids and
// userAdded: false; the user's own places in the replaced part are kept as is,
// and Gemini items with the same name as one of them are dropped.
export const mergeRefinedDay = ({ day, period, generated, newId = randomUUID }) => {
  const kept = userAddedItems(day, period);

  if (period === undefined) {
    const slots = generated.slots.map((s) => newSlot(day.id, s.period, s.area, s.items, kept, newId));
    return {
      id: day.id,
      dayNumber: day.dayNumber,
      prefecture: generated.prefecture,
      title: generated.title,
      slots: restoreUserItems(slots, kept, day.id),
    };
  }

  const others = day.slots.filter((s) => s.period !== period);
  const [replaced] = restoreUserItems(
    [newSlot(day.id, period, generated.area, generated.items, kept, newId)],
    kept,
    day.id
  );
  return { ...day, slots: inPeriodOrder([...others, replaced]) };
};
