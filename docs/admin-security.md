# Admin security and runtime contract

## Deployment gate (not deployed)

The admin origin must be a **distinct hostname** protected by a Cloudflare Access self-hosted application covering **the whole hostname**, with an allow policy for exactly `yorkluo@gmail.com` and `lyqlikai@qq.com`. Do not configure a bypass policy or trust the email header. The candidate `admin.mfpf.kdns.fr` is not confirmed by this implementation; use the actual approved hostname.

Set all three process environment variables together:

```dotenv
ADMIN_PUBLIC_ORIGIN=https://APPROVED-ADMIN-HOSTNAME
CF_ACCESS_TEAM_DOMAIN=https://YOUR-TEAM.cloudflareaccess.com
CF_ACCESS_AUD=YOUR-ACCESS-APPLICATION-AUD-TAG
```

These are configuration placeholders, not working production values. Origin is lowercase HTTPS hostname only, without a port/path/trailing slash. Team domain is the exact HTTPS Cloudflare team issuer, without trailing slash. Audience is one application's AUD tag, not a client secret. No JWT/JWKS URL can be supplied via environment, request headers or token fields. Existing `APP_MASTER_KEY`, `SETUP_TOKEN`, `DATA_DIR`, `BIND_HOST`, `PORT` remain unchanged.

With none configured, `/admin` and `/admin/*` return 503. Partial/invalid configuration fails startup. With configuration, requests require the **raw Host header** to exactly equal the configured hostname, plus verified Access JWT; arbitrary `X-Forwarded-Host` is ignored. Configure cloudflared/reverse proxy to preserve this Host. Direct-IP requests cannot enter admin, even with a valid JWT. Bind origin to loopback/private network and firewall it; use Cloudflare Tunnel or equivalent origin protection. Secure cookies require browser-facing HTTPS; never weaken cookie flags for testing.

`src/index.mjs` reads these variables directly. No new npm/runtime dependencies: Node >=22.12, Fastify and better-sqlite3 already installed; verification uses Node crypto and fetch. Package **both `server/src` and `server/admin`** beside package.json. The existing Dockerfile does not yet copy `admin`; add `COPY --chown=app:app admin ./admin` before shipping a Docker image. No deployment, DNS, Access policy or credential changes are performed here.

## Edge and origin authentication

Every admin response is behind origin verification, including login, setup, SPA fallback and static assets. Verification accepts only RS256 signatures with RSA keys of at least 2048 bits, exact configured issuer, matching configured audience (standard JWT string or audience array), finite future expiry, valid optional nbf, nonempty bounded subject, and one of the two **case-sensitive exact emails** above. `Cf-Access-Authenticated-User-Email` alone grants nothing. Wrong signature, algorithm, issuer, audience, email, time or missing assertion returns 403.

JWKS endpoint is fixed to `${CF_ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`; token `jku`/`x5u` cannot control fetches. HTTPS Cloudflare domain is validated, redirects disabled, timeout 5 seconds, body limited to 64 KiB, at most 16 keys. Keys cache for five minutes, concurrent refreshes deduplicate, and unknown key IDs trigger refresh no more than once per 30 seconds. During rotation a new key may therefore fail closed for up to 30 seconds. Expired cache/fetch errors fail closed; no stale-key fallback after expiry. Tests inject a local fixture fetch implementation only, never a production arbitrary URL option.

## Browser / application session contract

Frontend API contract is `docs/admin-api-contract.md`. Implemented endpoints:

- `GET /admin/session` returns `{authenticated, csrfToken, accessIdentity:{email}, accessEmail, user:{id,username}|null, initialized}`. `accessEmail` is a compatibility alias. This creates a prelogin session if needed and checks an authenticated app bearer is still valid.
- `POST /admin/session/login` with `{username,password}` and `POST /admin/session/setup` with `{setupToken,username,password}` call the actual existing API internally. Their response has the same session shape, with original success status (setup 201). Session ID and CSRF rotate on success. Existing setup token, 14-character minimum password and initialized-only-once rule remain enforced. No reset or new owner creation API is introduced.
- `POST /admin/session/logout` revokes the underlying application session, invalidates the old cookie, and replaces it with a fresh **unauthenticated** CSRF session; returns session shape plus `{ok:true}`. No authenticated credential remains usable.

Browser cookie `__Secure-admin_session` is host-only (no Domain), `Path=/admin; HttpOnly; Secure; SameSite=Strict`. Cookie values are random 256-bit identifiers; only SHA-256 hashes index server memory. App bearer exists only in bounded server memory, never browser JSON/storage, static files or logs; existing SQLite sessions hold only its hash. Every cookie binds both exact Access email and subject to an explicit application login. A cookie presented by the other Access identity cannot inherit its owner or CSRF privileges. Two allowed Cloudflare identities must still explicitly log into the desired existing app account; they are not silently mapped to one owner. Sharing application credentials intentionally selects the same account.

Memory holds at most 256 sessions. Prelogin TTL is 15 minutes; authenticated absolute TTL is 8 hours, not sliding. Expired sessions are removed on use and every minute; capacity eviction revokes associated application bearer. Logout/login rotation also revokes old bearer. Restart clears browser sessions and requires login again (mobile sessions remain unaffected). Use one process unless shared session storage is designed later; load balancing without sticky sessions will cause safe reauthentication failures. No SQLite migration/new admin table is needed.

All POST/PUT/DELETE require exact configured `Origin` and session `X-CSRF-Token`, including login/setup/logout. Missing/mismatched values return 403. No public CORS headers. Existing `/api/v1` endpoints still accept **only mobile bearer auth**, never this cookie.

## BFF inventory and scope

`/admin/api/v1/...` invokes existing `/api/v1/...` handlers in-process with only the session's server-held application credential. It does not forward caller Authorization, owner IDs, cookies, Access headers, Host or arbitrary proxy headers internally. Original validation, encryption, masking and owner filters remain authoritative. Only content-type and payload plus actual request IP are retained. Unknown/encoded paths and methods return 404; unauthenticated permitted resources return 401.

Allowed resources:

- `me`, `stats` GET.
- `llm-api-profiles` GET/POST, `/:id` PUT/DELETE; `/:id/models` GET (explicit external model discovery), `/:id/model-prompts` GET/PUT. Existing list GET already returns masked API-key status; no redundant secret-returning detail endpoint is needed. Custom provider headers remain write-only and are preserved if omitted.
- `characters` GET/POST, `/:id` PUT/DELETE; `/:id/voice` GET/PUT, `/:id/album` GET, `/:id/memories` GET/POST and `/:memoryId` PUT/DELETE.
- `character-avatars` POST **`{data:base64}` only**; `/:id` GET. MIME is derived from bytes, not supplied by browser.
- `media-configs` GET, `/:provider` PUT; private `media/:id` GET.
- `conversations` GET/POST (group creation/configuration, not chat dispatch).

Chat messages, job creation/events/stop, paid image/TTS task submission and mobile auth/setup paths are not exposed through BFF. Stored media/avatar URLs using `/api/v1/...` must be fetched through `/admin/api/v1/...` using same-origin credentials. Binary response MIME and bytes are preserved.

Existing ownership semantics are deliberately unchanged: private media configs, voice overrides, assets and avatars retain owner isolation. Existing globally shared character/profile/memory/statistics resources remain shared as before; this change does **not** claim to add multi-tenant isolation to legacy global tables.

## Static content

Only files physically inside `server/admin` with explicit HTML/JS/MJS/CSS/SVG/PNG/ICO content types can be served; realpath containment blocks symlink escape. Dotfiles, encoded paths, source-map/unknown extensions and traversal are rejected. Extensionless SPA fallback stays inside `/admin`, never catches session/BFF paths, and also requires Access. Missing assets return 404. HTML and assets are no-store, nosniff and no-referrer. CSP blocks external dependencies, inline scripts, framing, plugins and base URL overrides; scripts/styles/connect limited to self, images additionally allow local data/blob previews. No browser third-party runtime or external CDN.

## Verification

Run `cd server && npm test`. `test/admin.test.mjs` signs real RSA JWTs; it does not mock cryptographic verification. It covers missing configuration/Access, spoofed email, wrong raw Host, issuer/audience/email/signature/algorithm/time failures, allowed identities, bounded rotating JWKS, cookies/CSRF (including malformed Unicode), setup/login/logout, capacity/expiry, no cookie auth on mobile endpoints, explicit BFF path limits, cross-owner media config/avatar isolation, binary responses, CSP/static traversal and anonymous health. Existing API/chat/media/job regression tests run unchanged. Provider transport in admin fixtures throws if invoked, so no paid providers are called.
