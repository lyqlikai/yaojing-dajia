# Browser admin API contract (frontend / backend coordination)

Frontend owns server/admin/**. Backend owns serving, Access verification and BFF.

## Required session contract
- GET /admin/session -> { accessIdentity: {email}, initialized: boolean, authenticated: boolean, user?: {id,username}, csrfToken: string }. Must work before app login, behind verified Access. Only yorkluo@gmail.com and lyqlikai@qq.com.
- POST /admin/session/login {username,password}; POST /admin/session/setup {setupToken,username,password}; POST /admin/session/logout {}. Each returns session shape above (logout authenticated false). HttpOnly Secure SameSite cookie; never return bearer token. Login is explicit: two Access emails must NOT silently become the same app owner.
- Mutations send X-CSRF-Token from session response, credentials same-origin, JSON. 401 means app session expired, 403 means Access/CSRF denied. JSON errors {error,message?}.
- GET /admin/api/v1/... and non-chat mutation paths proxy existing /api/v1/... with server-side app credentials, including binary avatar/media GET. No bearer tokens in browser storage.

## Existing resources used verbatim
llm-api-profiles GET/POST, /:id PUT/DELETE; /:id/models GET only on explicit button (external discovery); /:id/model-prompts GET/PUT {modelId,enabled,prompt}.
characters GET/POST, /:id PUT/DELETE; character-avatars POST {data} -> {avatarUrl}; /characters/:id/voice GET/PUT; /characters/:id/memories GET/POST and /:memoryId PUT/DELETE; /characters/:id/album GET with limit and cursor; media/:id GET.
media-configs GET, /:provider PUT. stats GET with optional characterId/from/to. conversations GET/POST {type:'group',title,characterIds}.

## Existing API limits (do not imply absent operations exist)
No owner password rotation / rename API. No conversation title/member update/delete API. No album delete/import API. No persisted per-character image prompt settings API (appearance is available; image prompt is per paid task, excluded). No persistent group speaking-mode settings API (mode is per chat job, excluded). Custom headers are write-only: omit to preserve; explicit replacement object replaces entire map, {} clears. Explicit `PUT /characters/:id {llmProfileId:null}` now unlinks the existing association; omitting the field preserves it. This is tested through BFF, browser reload and disk reopen. Other listed candidate operations are not existing phone non-chat settings; see `admin-phone-settings-inventory.md` for source-level evidence. No speculative persistence/API is introduced.

## Character voice ownership and compatibility

- Shared MiMo UI edits only `baseUrl` and write-only `apiKey`. Legacy global voice fields may still appear in GET responses for older clients. Valid legacy personality writes are accepted but ignored (invalid/unsupported settings still rejected); they cannot change any character or future character defaults. Omitted keys preserve saved credentials. Independent Latent and LLM headers/settings are untouched.
- `POST /characters` optionally accepts `voice: {model,voice,language,format,description}`. Validation happens before insertion, and character + voice insert atomically. Omitted voice uses built-ins (`mimo-v2.5-tts`, `mimo_default`, `Chinese`, `wav`, empty description), never another role/global personality.
- `GET /characters/:id/voice` returns the resolved, standalone character settings. PUT is a partial merge preserving omitted character fields, not a reset to globals. `{}` is now a no-op. Voice-design mode requires description and rejects an explicit preset voice; provider dispatch omits `audio.voice` as required by MiMo.
- At first upgraded startup, an atomic additive `media_migrations` marker `character-voice-v1` snapshots previous effective global defaults + saved overrides into `media_character_voices` for existing users/characters. Missing rows and partial rows are covered; explicit saved values win. Subsequent startup does not re-import globals. Back up SQLite before upgrading; migration fails closed on invalid stored voice configurations or undecryptable credentials instead of silently resetting voices. Existing shared-character/owner semantics are unchanged.
- New TTS task submission uses only the character's five settings + shared URL/key. Legacy requests without `characterId` use built-ins. All chat read-aloud paths (private/group, legacy/durable-generated messages) submit the actual message's `characterId` to this one TTS task endpoint; there is no separate legacy TTS transport. Accepted tasks preserve their encrypted dispatch snapshot across config edits/restart and are not rewritten or automatically replayed after an uncertain submission.

Session field names above are proposed: backend agent should preserve them or update this document and notify frontend.
