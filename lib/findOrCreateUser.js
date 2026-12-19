// The signed-in user's User document, created on demand from Clerk.
//
// Users used to be created only by the Clerk webhook (user.created). When it
// never arrived (local dev, webhook not set up, wrong secret, handler error)
// the user existed in Clerk but not in MongoDB, and every trip route 404'd.
// Now the first request from a signed-in user creates it, and the webhook
// shares the same upsert, so whichever comes first wins and the other is a
// no-op.

import { clerkClient } from "@clerk/express";
import User from "../models/user.model.js";

// { username, email, img } from Clerk's user, in either shape:
// - the backend SDK (clerkClient.users.getUser): camelCase
// - the webhook payload (evt.data): snake_case
export const userFieldsFromClerk = (clerkUser) => {
  const emails = (clerkUser.emailAddresses ?? clerkUser.email_addresses ?? []).map((e) => ({
    id: e.id,
    address: e.emailAddress ?? e.email_address,
  }));
  const primaryId = clerkUser.primaryEmailAddressId ?? clerkUser.primary_email_address_id;
  const email = (emails.find((e) => e.id === primaryId) ?? emails[0])?.address;
  const username = clerkUser.username || email || clerkUser.id;
  const img = clerkUser.imageUrl ?? clerkUser.image_url;
  return {
    username,
    ...(email && { email }),
    ...(img && { img }),
  };
};

// Used when the username is already taken by another user.
export const fallbackUsername = (username, clerkUserId) =>
  `${username}-${clerkUserId.slice(-6)}`;

const duplicateKeyField = (error) =>
  error?.code === 11000 ? Object.keys(error.keyPattern ?? error.keyValue ?? {})[0] ?? "" : null;

// Creates the User for clerkUserId with fields unless it exists, and returns
// it. Safe when called concurrently: only one document is ever created.
export const upsertUser = async (clerkUserId, fields, { UserModel = User } = {}) => {
  const upsert = (values) =>
    UserModel.findOneAndUpdate(
      { clerkUserId },
      { $setOnInsert: { ...values, clerkUserId } },
      { upsert: true, returnDocument: "after" }
    );
  const existing = async (error) => {
    const user = await UserModel.findOne({ clerkUserId });
    if (!user) throw error;
    return user;
  };

  try {
    return await upsert(fields);
  } catch (error) {
    const field = duplicateKeyField(error);
    if (field === null) throw error;
    // Another request created this user at the same moment.
    if (field === "clerkUserId" || field === "") return existing(error);
    // The username (or email) is taken by a different user. The schema no
    // longer makes those unique, but an older database may still have the
    // unique index, so retry with a username that can't collide.
    try {
      return await upsert({ ...fields, username: fallbackUsername(fields.username, clerkUserId) });
    } catch (retryError) {
      if (duplicateKeyField(retryError) === "clerkUserId") return existing(retryError);
      throw retryError;
    }
  }
};

// The User for clerkUserId. Fetched from Clerk and created only when missing.
export const findOrCreateUser = async (
  clerkUserId,
  { UserModel = User, getClerkUser = (id) => clerkClient.users.getUser(id) } = {}
) => {
  const user = await UserModel.findOne({ clerkUserId });
  if (user) return user;
  const clerkUser = await getClerkUser(clerkUserId);
  return upsertUser(clerkUserId, userFieldsFromClerk(clerkUser), { UserModel });
};

// For route handlers: the signed-in user's User, or sends 401 and returns
// null. Never 404s: a missing User is created.
export const requireUser = async (req, res, deps) => {
  const clerkUserId = req.auth().userId;
  if (!clerkUserId) {
    res.status(401).json("Not authenticated!");
    return null;
  }
  return findOrCreateUser(clerkUserId, deps);
};
