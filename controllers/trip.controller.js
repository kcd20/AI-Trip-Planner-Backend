import Trip from "../models/trip.model.js";
import User from "../models/user.model.js";
import { randomUUID } from "crypto";
import { validateStructuredTrip } from "../lib/schemas.js";

// Signed-in user's User document, or sends 401/404 and returns null.
const findCurrentUser = async (req, res) => {
  const clerkUserId = req.auth().userId;
  if (!clerkUserId) {
    res.status(401).json("Not authenticated!");
    return null;
  }
  const user = await User.findOne({ clerkUserId });
  if (!user) {
    res.status(404).json("User not found");
    return null;
  }
  return user;
};

// The trip in req.params.id if it belongs to user, or sends 404/403 and
// returns null.
const findOwnTrip = async (req, res, user) => {
  const trip = await Trip.findOne({ id: req.params.id });
  if (!trip) {
    res.status(404).json("Trip not found");
    return null;
  }
  if (!trip.user.equals(user._id)) {
    res.status(403).json("Not your trip");
    return null;
  }
  return trip;
};

// Flat copies of profile fields, kept so the saved-trips list keeps working.
const flatFieldsFromProfile = (profile) => ({
  destinations: profile.destinations,
  lengthOfTrip: String(profile.lengthOfTrip),
  arrivalAirport: profile.arrivalAirport,
  departureAirport: profile.departureAirport,
  timeOfArrival: profile.timeOfArrival,
  timeOfDeparture: profile.timeOfDeparture,
});

export const getUserTrips = async (req, res) => {
  const user = await findCurrentUser(req, res);
  if (!user) return;

  const userTrips = await Trip.find({ user: user._id });

  res.status(200).json(userTrips);
};

export const getTrip = async (req, res) => {
  const user = await findCurrentUser(req, res);
  if (!user) return;
  const trip = await findOwnTrip(req, res, user);
  if (!trip) return;

  res.status(200).json(trip);
};

export const postCreateTrip = async (req, res) => {
  const user = await findCurrentUser(req, res);
  if (!user) return;

  const body = req.body ?? {};
  let tripFields;

  if (body.profile !== undefined || body.itinerary !== undefined) {
    // Structured trip: { profile, itinerary }, both required.
    const { profile, itinerary, details } = validateStructuredTrip(body);
    if (details) {
      return res.status(400).json({ error: "Invalid trip", details });
    }
    tripFields = { ...flatFieldsFromProfile(profile), profile, itinerary };
  } else {
    // Legacy shape: flat fields + markdown tripDetails. Remove once the
    // frontend sends { profile, itinerary }.
    const {
      destinations,
      lengthOfTrip,
      arrivalAirport,
      departureAirport,
      timeOfArrival,
      timeOfDeparture,
      tripDetails,
    } = body;
    tripFields = {
      destinations,
      lengthOfTrip,
      arrivalAirport,
      departureAirport,
      timeOfArrival,
      timeOfDeparture,
      tripDetails,
    };
  }

  const id = `${Date.now()}-${randomUUID()}`;

  const newTrip = new Trip({
    ...tripFields,
    user: user._id,
    id: id,
    createdOn: Date.now(),
  });
  const trip = await newTrip.save();
  res.status(200).json(trip);
};

// Replaces a saved trip's profile and itinerary. A legacy markdown trip saved
// here becomes a structured trip. id, user and createdOn don't change.
export const putUpdateTrip = async (req, res) => {
  const user = await findCurrentUser(req, res);
  if (!user) return;
  const trip = await findOwnTrip(req, res, user);
  if (!trip) return;

  const { profile, itinerary, details } = validateStructuredTrip(req.body);
  if (details) {
    return res.status(400).json({ error: "Invalid trip", details });
  }

  trip.set({
    ...flatFieldsFromProfile(profile),
    profile,
    itinerary,
    tripDetails: undefined,
    updatedOn: Date.now(),
  });
  const updated = await trip.save();
  res.status(200).json(updated);
};

export const deletePost = async (req, res) => {
  const user = await findCurrentUser(req, res);
  if (!user) return;
  const trip = await findOwnTrip(req, res, user);
  if (!trip) return;

  await Trip.deleteOne({ _id: trip._id });

  res.status(200).json("Post has been deleted");
};
