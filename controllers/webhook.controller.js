import { upsertUser, userFieldsFromClerk } from "../lib/findOrCreateUser.js"
import { Webhook } from "svix"

export const clerkWebHook = async (req, res) => {
    const WEBHOOK_SECRET = process.env.CLERK_WEBHOOK_SECRET;

    if(!WEBHOOK_SECRET) {
        throw new Error("Webhook secret not found")
    }

    const payload = req.body;
    const headers = req.headers;

    const wh = new Webhook(WEBHOOK_SECRET);
    let evt;
    try {
        evt = wh.verify(payload, headers);
    } catch (err) {
        return res.status(400).json({
            message: "Webhook verification failed"
        });
    }

    // Same upsert as the trip routes, so a user already created on demand
    // is left as it is.
    if (evt.type === "user.created") {
        await upsertUser(evt.data.id, userFieldsFromClerk(evt.data));
    }
    
    // if (evt.type === "user.deleted") {
    //     const deletedUser = await User.findOneAndDelete({
    //         clerkUserId: evt.data.id,
    //     });

    //     await Post.deleteMany({user:deletedUser._id})
    //     await Comment.deleteMany({user:deletedUser._id})
    // }

    return res.status(200).json({
        message: "Webhook received",
    })
}