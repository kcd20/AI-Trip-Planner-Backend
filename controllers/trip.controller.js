import Trip from "../models/trip.model.js";
import User from "../models/user.model.js";
import { randomUUID } from "crypto";
import {
  checkItineraryMatchesProfile,
  formatZodIssues,
  itinerarySchema,
  profileSchema,
} from "../lib/schemas.js";

export const getUserTrips = async (req, res) => {
  const clerkUserId = req.auth.userId;

  if (!clerkUserId) {
    return res.status(401).json("Not authenticated!");
  }

  const user = await User.findOne({ clerkUserId });

  const userTrips = await Trip.find({ user: user._id });

  res.status(200).json(userTrips);
};

export const getTrip = async (req, res) => {
  const clerkUserId = req.auth.userId;

  if (!clerkUserId) {
    return res.status(401).json("Not authenticated!");
  }

  const id = req.params.id;

  const trip = await Trip.findOne({ id });

  res.status(200).json(trip);
};

export const postCreateTrip = async (req, res) => {
  const clerkUserId = req.auth.userId;
  if (!clerkUserId) {
    return res.status(401).json("Not authenticated!");
  }

  const user = await User.findOne({ clerkUserId });

  if (!user) {
    return res.status(404).json("User not found");
  }

  const body = req.body ?? {};
  let tripFields;

  if (body.profile !== undefined || body.itinerary !== undefined) {
    // Structured trip: { profile, itinerary }, both required.
    const profile = profileSchema.safeParse(body.profile);
    const itinerary = itinerarySchema.safeParse(body.itinerary);
    const details = [
      ...(profile.success ? [] : formatZodIssues(profile.error, "profile")),
      ...(itinerary.success ? [] : formatZodIssues(itinerary.error, "itinerary")),
    ];
    if (profile.success && itinerary.success) {
      details.push(
        ...checkItineraryMatchesProfile(itinerary.data, profile.data).map(
          (m) => `itinerary: ${m}`
        )
      );
    }
    if (details.length) {
      return res.status(400).json({ error: "Invalid trip", details });
    }

    const p = profile.data;
    tripFields = {
      // Flat copies keep the saved-trips list working.
      destinations: p.destinations,
      lengthOfTrip: String(p.lengthOfTrip),
      arrivalAirport: p.arrivalAirport,
      departureAirport: p.departureAirport,
      timeOfArrival: p.timeOfArrival,
      timeOfDeparture: p.timeOfDeparture,
      profile: p,
      itinerary: itinerary.data,
    };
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

export const deletePost = async (req, res) => {
  const clerkUserId = req.auth.userId;

  if (!clerkUserId) {
    return res.status(401).json("Not authenticated!");
  }

  const trip = await Trip.findOne({ id: req.params.id });
  await Trip.deleteOne(trip);

  res.status(200).json("Post has been deleted");
};
