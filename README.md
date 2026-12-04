<div align="center">
  <img src="assets/yaojing_icon.png" alt="妖精打架" width="112" />

# 妖精打架

**A private, server-backed AI character chat app.**

Android client + self-hosted API. Provider credentials and chat data belong on the server; the client connects only to the 妖精打架 API.

</div>

## Project status

This project is under active development. The current code includes the mobile client flow and a tested Node.js API for owner setup, centrally managed encrypted LLM profiles, characters, private/group conversations, durable streamed chat jobs, context summaries, character-scoped memories, media tasks, and usage statistics. A signed Android release still depends on the hosted build and emulator verification gates.

The Android client is based on [Kelivo](https://github.com/Chevey339/kelivo), licensed under AGPL-3.0. See [`LICENSE`](LICENSE) and retain the license and third-party notices when modifying or distributing this project.

## Architecture

- `lib/features/yaojing_dajia/` — mobile client and authenticated API connection.
- `server/` — Node.js 22 / Fastify API, SQLite storage, encrypted provider secrets, tests, and container files.
- `android/` — Android application configuration and native integration.

## Server development

```sh
cd server
npm ci
npm test
npm run check
```

For local/container setup and security requirements, read [`server/README.md`](server/README.md). Never commit `.env`, provider API keys, setup tokens, signing keys, or production data. Keep the application encryption master key backed up separately from the database.

## Android development

Requirements: Flutter 3.47.6, Java 17, Android SDK, and network access for Flutter/Gradle dependencies.

```sh
flutter pub get --enforce-lockfile
dart run flutter_launcher_icons -f flutter_launcher_icons.yaml
flutter test
flutter build apk --debug
```

The repository CI workflow runs server tests and Android client verification. Its debug APK is a short-retention preview artifact, not a signed production release. A GitHub Release will be published only after the app is built and verified.

## License

AGPL-3.0. The upstream Kelivo license and notices are preserved in this repository.
