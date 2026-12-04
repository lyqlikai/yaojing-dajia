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
