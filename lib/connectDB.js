import mongoose from "mongoose";
import User from "../models/user.model.js";

const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGO);
    console.log("MongoDB is connected");
    // Drops indexes no longer in the schema, i.e. the old unique indexes on
    // username and email, so they can't block creating a user.
    const dropped = await User.syncIndexes();
    if (dropped.length) console.log(`Dropped old User indexes: ${dropped.join(", ")}`);
  } catch (err) {
    console.log(err);
  }
};

export default connectDB;
