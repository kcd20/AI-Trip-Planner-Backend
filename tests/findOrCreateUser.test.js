import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  findOrCreateUser,
  requireUser,
  upsertUser,
  userFieldsFromClerk,
} from "../lib/findOrCreateUser.js";

const tick = () => new Promise((resolve) => setImmediate(resolve));

// Enough of the mongoose User model for these tests. Like MongoDB, an upsert
// finds, then inserts, with a gap in between where another request can get
// in, and unique indexes reject duplicates with error code 11000.
const fakeUserModel = ({ unique = ["clerkUserId"], users = [] } = {}) => {
  const docs = users.map((u) => ({ ...u }));
  const calls = { findOne: 0, upsert: 0 };
  const matches = (filter) => (d) => Object.entries(filter).every(([k, v]) => d[k] === v);
  return {
    docs,
    calls,
    async findOne(filter) {
      calls.findOne += 1;
      await tick();
      return docs.find(matches(filter)) ?? null;
    },
    async findOneAndUpdate(filter, update, options) {
      calls.upsert += 1;
      assert.equal(options.upsert, true);
      await tick();
      const found = docs.find(matches(filter));
      if (found) return found;
      await tick();
      const doc = { ...filter, ...update.$setOnInsert };
      for (const field of unique) {
        if (doc[field] !== undefined && docs.some((d) => d[field] === doc[field])) {
          throw Object.assign(new Error(`E11000 duplicate key error: ${field}`), {
            code: 11000,
            keyPattern: { [field]: 1 },
          });
        }
      }
      docs.push(doc);
      return doc;
    },
  };
};

// clerkClient.users.getUser's shape (camelCase).
const clerkUser = (overrides = {}) => ({
  id: "user_abc123XYZ789",
  username: null,
  primaryEmailAddressId: "idn_2",
  emailAddresses: [
    { id: "idn_1", emailAddress: "old@example.com" },
    { id: "idn_2", emailAddress: "kai@example.com" },
  ],
  imageUrl: "https://img.clerk.com/kai.png",
  ...overrides,
});

const getClerkUserMock = (user = clerkUser()) => {
  const fn = async (id) => {
    fn.calls.push(id);
    await tick();
    return { ...user, id };
  };
  fn.calls = [];
  return fn;
};

describe("userFieldsFromClerk", () => {
  test("SDK user: primary email, username falls back to it, imageUrl", () => {
    assert.deepEqual(userFieldsFromClerk(clerkUser()), {
      username: "kai@example.com",
      email: "kai@example.com",
      img: "https://img.clerk.com/kai.png",
    });
    assert.equal(userFieldsFromClerk(clerkUser({ username: "kai" })).username, "kai");
  });

  test("no primary email id: the first email", () => {
    assert.equal(userFieldsFromClerk(clerkUser({ primaryEmailAddressId: null })).email, "old@example.com");
  });

  test("webhook payload (snake_case), with image_url", () => {
    const fields = userFieldsFromClerk({
      id: "user_1",
      username: null,
      primary_email_address_id: "e1",
      email_addresses: [{ id: "e1", email_address: "a@example.com" }],
      image_url: "https://img.clerk.com/a.png",
    });
    assert.deepEqual(fields, { username: "a@example.com", email: "a@example.com", img: "https://img.clerk.com/a.png" });
  });

  test("no email at all: username is the Clerk id, email left out", () => {
    const fields = userFieldsFromClerk(clerkUser({ emailAddresses: [], imageUrl: undefined }));
    assert.deepEqual(fields, { username: "user_abc123XYZ789" });
  });
});

describe("findOrCreateUser", () => {
  test("a missing user is created from Clerk data", async () => {
    const UserModel = fakeUserModel();
    const getClerkUser = getClerkUserMock();
    const user = await findOrCreateUser("user_abc123XYZ789", { UserModel, getClerkUser });
    assert.deepEqual(getClerkUser.calls, ["user_abc123XYZ789"]);
    assert.deepEqual(user, {
      clerkUserId: "user_abc123XYZ789",
      username: "kai@example.com",
      email: "kai@example.com",
      img: "https://img.clerk.com/kai.png",
    });
    assert.equal(UserModel.docs.length, 1);
  });

  test("an existing user isn't fetched from Clerk", async () => {
    const existing = { clerkUserId: "user_1", username: "kai", email: "kai@example.com" };
    const UserModel = fakeUserModel({ users: [existing] });
    const getClerkUser = getClerkUserMock();
    const user = await findOrCreateUser("user_1", { UserModel, getClerkUser });
    assert.deepEqual(user, existing);
    assert.equal(getClerkUser.calls.length, 0);
    assert.equal(UserModel.calls.upsert, 0);
  });

  test("two concurrent calls create one user", async () => {
    const UserModel = fakeUserModel();
    const getClerkUser = getClerkUserMock();
    const [a, b] = await Promise.all([
      findOrCreateUser("user_abc123XYZ789", { UserModel, getClerkUser }),
      findOrCreateUser("user_abc123XYZ789", { UserModel, getClerkUser }),
    ]);
    assert.equal(UserModel.docs.length, 1);
    assert.equal(a, b);
    // both missed the first lookup, so both asked Clerk
    assert.equal(getClerkUser.calls.length, 2);
  });

  test("a duplicate clerkUserId error re-reads the user created by the other request", async () => {
    const created = { clerkUserId: "user_1", username: "kai" };
    const UserModel = fakeUserModel();
    // the upsert loses the race: the other request's document appears and
    // this one gets 11000, as MongoDB can report on concurrent upserts
    UserModel.findOneAndUpdate = async () => {
      UserModel.docs.push(created);
      throw Object.assign(new Error("E11000"), { code: 11000, keyPattern: { clerkUserId: 1 } });
    };
    assert.equal(await upsertUser("user_1", { username: "kai" }, { UserModel }), created);
  });

  test("username taken by a different user: falls back to a unique one", async () => {
    const other = { clerkUserId: "user_other", username: "kai@example.com", email: "x@example.com" };
    const UserModel = fakeUserModel({ unique: ["clerkUserId", "username"], users: [other] });
    const user = await findOrCreateUser("user_abc123XYZ789", { UserModel, getClerkUser: getClerkUserMock() });
    assert.equal(user.username, "kai@example.com-XYZ789");
    assert.equal(user.email, "kai@example.com");
    assert.equal(UserModel.docs.length, 2);
  });

  test("other errors are not swallowed", async () => {
    const UserModel = fakeUserModel();
    UserModel.findOneAndUpdate = async () => {
      throw new Error("connection lost");
    };
    await assert.rejects(
      findOrCreateUser("user_1", { UserModel, getClerkUser: getClerkUserMock() }),
      /connection lost/
    );
  });
});

describe("requireUser", () => {
  const fakeRes = () => {
    const res = { statusCode: null, body: undefined };
    res.status = (code) => ((res.statusCode = code), res);
    res.json = (body) => ((res.body = body), res);
    return res;
  };

  test("signed in with no User yet: creates it and sends nothing (the route goes on)", async () => {
    const UserModel = fakeUserModel();
    const res = fakeRes();
    const req = { auth: () => ({ userId: "user_abc123XYZ789" }) };
    const user = await requireUser(req, res, { UserModel, getClerkUser: getClerkUserMock() });
    assert.equal(user.clerkUserId, "user_abc123XYZ789");
    assert.equal(res.statusCode, null);
  });

  test("not signed in: 401, and Clerk isn't asked", async () => {
    const getClerkUser = getClerkUserMock();
    const res = fakeRes();
    const user = await requireUser({ auth: () => ({ userId: null }) }, res, { UserModel: fakeUserModel(), getClerkUser });
    assert.equal(user, null);
    assert.equal(res.statusCode, 401);
    assert.equal(getClerkUser.calls.length, 0);
  });
});
