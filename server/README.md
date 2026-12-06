# 妖精打架 Server

Node.js 22 API service for the 妖精打架 mobile client. The server owns user data and provider credentials; the Android client should connect only to this API, never directly to LLM or media providers.

## Local run

```sh
cp .env.example .env
# Set APP_MASTER_KEY to 64 random hex characters and SETUP_TOKEN to a long random value.
npm ci
npm test
npm start
```

Keep `.env` private. Back up `APP_MASTER_KEY` separately from the database: encrypted provider keys cannot be recovered without it. The first owner account is created once with `POST /api/v1/setup` and the setup token; there is no public registration route.

## Container run

```sh
cp .env.example .env
# Edit .env; never use the sample placeholder values.
docker compose up --build -d
```

Compose publishes only `127.0.0.1:3000`. Put HTTPS ingress in front of it. Do not expose the container port directly to the Internet. The SQLite volume is persistent; include the database and separately backed-up master key in the recovery plan.

## Current API slice

- One-time owner setup, login, bearer sessions
- Reusable encrypted LLM API profiles and model-list proxy
- Digital-character CRUD with profile selection and character-level context budget
- Private/group conversation creation and SSE chat responses
- Context summarization when the configured budget is exceeded
- Usage statistics with daily buckets

Media tasks, durable group turn orchestration, character-scoped long-term memory, and the mobile client UI are included in this project snapshot. The hosted Android build and emulator acceptance gates are still required before calling the release production-ready.

## Character avatars and photo albums

- The client selects an image from the device using the existing `image_picker` dependency. `POST /api/v1/character-avatars` accepts JSON `{ "data": "<base64 image bytes>" }`, up to 5 MiB decoded, and returns an opaque `avatarUrl` for character create/update. PNG, JPEG, GIF and WebP signatures are accepted; SVG and arbitrary remote URLs are not. Upload and assignment are separate requests, so cancelled creation or failed assignment can leave an unused private upload; no automatic garbage collection is implemented.
- `GET /api/v1/character-avatars/:id` and existing `GET /api/v1/media/:id` require the owning session. Images are stored with private file permissions beside the SQLite database in `media/`; they are not public static files. The client never forwards its session to external image URLs or follows image HTTP redirects.
- `GET /api/v1/characters/:id/album?limit=30&cursor=...` returns newest-first image assets, a stable opaque next cursor, and no duplicates. It reads completed, character-tagged image tasks across all conversations, so existing images appear without a one-time migration. Audio/TTS, failed tasks, other owners' assets and untagged images are excluded. Untagged historical tasks cannot safely be assigned to a character; historical conversation placement cannot be reconstructed because older clients only displayed generated pictures in memory.
- `POST /api/v1/conversations/:id/images` with `{ "taskId": "<completed image task UUID>" }` publishes one persistent assistant message, with the speaker taken from the task, not a mutable client selection. It validates ownership and conversation membership. Repeating the request returns the same message; publishing that task into a different conversation is rejected. Completed photos remain in the album even if chat publication fails; the client can retry publication without another provider call.
- On server startup, additive `CREATE TABLE IF NOT EXISTS` migrations create `character_avatars`, `media_messages` and album query indexes. Existing tables/rows are preserved. No new environment variables, provider configuration, or data-backfill command is needed. A future approved rollout must update the server before the client and retain/back up **both SQLite and its `media/` directory**. If an ingress imposes a body-size limit, permit the avatar JSON envelope (up to 7 MiB) on the upload route; the normal API body limit is unchanged.
