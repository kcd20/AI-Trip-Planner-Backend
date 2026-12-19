import { Schema } from "mongoose";
import mongoose from "mongoose";

const userSchema = new Schema(
  {
    clerkUserId: {
      type: String,
      required: true,
      unique: true,
    },
    // Not unique: clerkUserId is the identity. The same email can belong to
    // more than one Clerk account (e.g. deleted and signed up again), and
    // usernames fall back to the email. lib/connectDB.js drops the old
    // unique indexes from existing databases.
    username: {
      type: String,
      required: true,
    },
    // Not required: a Clerk account may have no email (e.g. phone sign-in).
    email: {
      type: String,
    },
    img: {
      type: String,
    },
  },
  { timestamps: true }
);

export default mongoose.model("User", userSchema);
