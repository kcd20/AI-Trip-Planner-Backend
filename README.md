# AI Japan Trip Planner: backend

An Express API that turns a traveller's answers ("5 days in Tokyo and Kyoto in April, two of us, we love food and temples") into a day-by-day Japan itinerary using Google Gemini. Signed-in users can also save, edit and delete their trips. The React frontend lives in a separate repository.

**Stack:** Node.js (20.19+), Express 5, Google Gemini (`gemini-3.1-flash-lite`), MongoDB with Mongoose, Clerk for sign-in, zod for validation.

## How it works

### Generating an itinerary

`POST /generate` is the core of the app:

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant API as Express API
    participant G as Gemini
    FE->>API: POST /generate { profile }
    API->>API: validate the profile (zod)
    API->>API: build the prompt and JSON response schema
    API->>G: prompt + response schema
    G-->>API: itinerary JSON
    API->>API: validate the itinerary, add IDs
    API-->>FE: { itinerary }
```

1. **Validate the profile.** The request body is a trip profile: destinations (prefectures), trip length, flights, and optional preferences such as travel month, group, interests, pace, diet, theme parks, day trips and transport. `profileSchema` in [lib/schemas.js](lib/schemas.js) checks it and drops unknown fields. Invalid input gets a `400` listing what's wrong.
2. **Build the prompt.** [lib/prompt.js](lib/prompt.js) turns the profile into plain-English instructions. Each preference adds guidance. For example, a family with young children gets kid-friendly places and earlier evenings, and a vegetarian diet changes every food recommendation. Some rules apply to every trip:
   - real, named places
   - the nearest station for each place
   - directions between parts of the day, using public transport rather than taxis
   - a food stop in every morning, afternoon and evening
   - an exact number of day trips, worked out in code
   - a "What to wear" tip and a "What to eat in …" tip for each destination
3. **Ask Gemini for JSON.** [lib/geminiSchemas.js](lib/geminiSchemas.js) builds a response schema, so Gemini replies in the itinerary's exact shape instead of free text. [lib/gemini.js](lib/gemini.js) makes the call.
4. **Check the answer.** The reply is parsed and validated against `generatedItinerarySchema`. The server also checks that it fits the profile: the right number of days, numbered in order, and only the chosen prefectures. If the reply can't be used, Gemini is asked once more. If that fails too, the client gets a `502`.
5. **Add IDs.** Days get `d1`, `d2`…, slots get `d1-morning`…, and each place gets a UUID and `userAdded: false`. The frontend uses these IDs to edit the itinerary.

### The itinerary shape

```jsonc
{
  "overview": "2-4 sentences about the trip",
  "days": [
    {
      "id": "d3",
      "dayNumber": 3,
      "prefecture": "Kyoto",          // where they sleep that night
      "title": "Nara Day Trip",
      "dayTrip": "Nara",              // only on day-trip days
      "slots": [
        {
          "id": "d3-morning",
          "period": "morning",        // morning | afternoon | evening, in that order
          "area": "Nara Park",
          "travel": "From Kyoto Station, take the JR Nara Line to Nara, about 45 minutes.",
          "items": [                  // 1 to 4 places
            {
              "id": "…uuid…",
              "place": "Todai-ji Temple",
              "note": "See the Great Buddha in one of the world's largest wooden buildings.",
              "station": "Kintetsu-Nara (Kintetsu-Nara Line)",
              "userAdded": false      // true for places the user added themselves
            }
          ]
        }
      ]
    }
  ],
  "tips": [{ "title": "What to wear", "text": "…" }]
}
```

The zod schemas in [lib/schemas.js](lib/schemas.js) define this shape. There are two versions:

- **Generated** (`generatedItinerarySchema`): strict about what Gemini must return.
- **Stored** (`itinerarySchema`): looser, because users can edit a trip. They can add their own places without a station, leave a note empty or remove a whole part of a day.

### Refining part of an itinerary

`POST /generate/refine` reworks one day, or one part of a day, without regenerating the whole trip. The body carries:

- `profile` and `itinerary`: the trip as it is now.
- `dayId`: the day to rework.
- `period` (optional): `morning`, `afternoon` or `evening`. Without it, the whole day is reworked.
- `request` (optional): what to change, e.g. "make this a day trip to Kamakura". Without it, Gemini suggests a different alternative.

Places the user added themselves (`userAdded: true`) are always kept in their original positions. Gemini is told to plan around them and not to repeat them. [lib/refine.js](lib/refine.js) merges the reply back into the day. The server then checks that the whole itinerary is still valid and responds with `{ day }`.

### Saving trips, users and sign-in

Sign-in uses [Clerk](https://clerk.com). `clerkMiddleware()` reads the session token sent by the frontend, and the trip routes use the signed-in user's Clerk ID.

Each Clerk user has a matching `User` document in MongoDB, and saved trips point to it:

- **On first request:** [lib/findOrCreateUser.js](lib/findOrCreateUser.js) creates the `User` from the user's Clerk profile. The create is safe if two requests arrive at once.
- **Clerk webhook:** the `user.created` event at `POST /webhooks/clerk` creates it with the same code. Its signature is checked with svix.

Either path can come first, and the other then does nothing.

Every trip route checks ownership. A trip that doesn't exist returns `404`, and a trip that belongs to someone else returns `403`.

A `Trip` stores:

- `profile` and `itinerary`
- flat copies of a few profile fields (destinations, length, flights) for the saved-trips list
- `createdOn` and `updatedOn` timestamps

Trips saved before structured itineraries existed keep a markdown `tripDetails` instead.

## API

| Method | Path | Sign-in | What it does |
| --- | --- | --- | --- |
| `POST` | `/generate` | no | Profile in, `{ itinerary }` out |
| `POST` | `/generate/refine` | no | Rework a day or part of a day, `{ day }` out |
| `GET` | `/trip/saved` | yes | The user's saved trips |
| `GET` | `/trip/get/:id` | yes | One saved trip |
| `POST` | `/trip/create` | yes | Save `{ profile, itinerary }` |
| `PUT` | `/trip/:id` | yes | Replace a saved trip's `profile` and `itinerary` |
| `DELETE` | `/trip/:id` | yes | Delete a saved trip |
| `POST` | `/webhooks/clerk` | Clerk signature | Create the `User` when someone signs up |

Errors:

| Status | Meaning |
| --- | --- |
| `400` | Invalid input; `details` lists each problem |
| `401` | Not signed in |
| `403` | The trip belongs to another user |
| `404` | Trip not found |
| `429` (`rate_limited`) | Gemini's free quota ran out |
| `502` | Gemini twice returned an itinerary that failed validation |
| `503` (`model_overloaded`) | Gemini is overloaded |

## Project layout

```text
index.js                 Express app: CORS, Clerk, routes, error handler
routes/                  URL → controller
controllers/
  generate.controller.js POST /generate
  refine.controller.js   POST /generate/refine
  trip.controller.js     saved-trip routes, with ownership checks
  webhook.controller.js  Clerk user.created webhook
lib/
  schemas.js             zod schemas: profile, itinerary, refine request
  prompt.js              builds the Gemini prompts from a profile
  geminiSchemas.js       JSON response schemas sent to Gemini
  gemini.js              Gemini call, retry, error → HTTP status
  refine.js              merges a refined day, keeping user-added places
  findOrCreateUser.js    signed-in user → MongoDB User, created on demand
  connectDB.js           MongoDB connection
models/                  Mongoose models: User, Trip
tests/                   node:test unit tests
```

## Running it locally

You need Node.js 20.19 or later, Yarn, a MongoDB database (a free Atlas cluster works), a Clerk application and a Gemini API key.

1. Install dependencies:

   ```bash
   yarn install
   ```

2. Create a `.env` file in the project root:

   ```bash
   MONGO=mongodb+srv://…              # MongoDB connection string
   GEMINI=…                           # Gemini API key
   CLERK_PUBLISHABLE_KEY=pk_…
   CLERK_SECRET_KEY=sk_…
   CLERK_WEBHOOK_SECRET=whsec_…       # only needed for the webhook
   CLIENT_URL=http://localhost:5173   # the frontend's URL, for CORS
   ```

3. Start the server:

   ```bash
   yarn start
   ```

   It listens on port 3000 and restarts when a source file changes.

Try it without the frontend:

```bash
curl -X POST localhost:3000/generate \
  -H 'Content-Type: application/json' \
  -d '{"profile": {"destinations": ["Kyoto"], "lengthOfTrip": 3}}'
```

Notes:

- **Webhooks don't reach localhost.** Clerk can't call your machine, but you don't need it to: users are created on their first signed-in request.
- **Each `/generate` call uses Gemini quota.** On the free tier, keep test calls to a handful.
- **Free Atlas clusters pause after a while.** If the server can't reach MongoDB, resume the cluster in Atlas.

## Tests

```bash
yarn test
```

The tests use Node's built-in test runner and don't call Gemini, MongoDB or Clerk. They cover:

- profile and itinerary validation
- the prompt text for each preference
- the Gemini response schemas
- the refine merge, including keeping user-added places
- creating users on demand, including two requests at once

## Deployment

The app is deployed on Render from the `main` branch. Set the same environment variables there as in `.env`, with `CLIENT_URL` set to the deployed frontend's URL.
