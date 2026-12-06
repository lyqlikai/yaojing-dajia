# Configuration pages and model-scoped prompt handoff

## Delivered behavior

- Custom configuration editors use normal responsive routes: API profile creation/editing, model discovery/manual model selection, model priority prompt, character/API linking, group participant selection, character advanced/persona settings, voice, memory creation/editing, media-provider settings, and image-generation description.
- The shared page shell scrolls with keyboard insets and bounds desktop content width. Save failures stay in the editor with the draft; cancel/back does not submit. Late completions only pop the originating current route. Character creation now waits for its POST before dismissing.
- Settings flow: **模型与 API → 模型列表 → select actual model ID → 模型高级提示词**. Saving priority text does not change the default model; a separate explicit action sets the default. The page includes an enable toggle, multiline priority system text, profile/model labels, and an optional benign example that does not enable injection.
- New profiles/models start with injection off. Text does not replace character persona or get stored as conversation history. The UI does not claim that system-message order overrides provider safety or instruction hierarchy.

## Modal audit

`lib/features/yaojing_dajia/` has exactly one `showDialog` / `AlertDialog`: `_CharacterMemoryPageState._delete`, destructive confirmation titled **删除这条记忆？**. No configuration dialog, general-dialog route, or modal bottom sheet remains. Image previews use their existing normal routes. Upstream Kelivo UI was deliberately not changed.

`server/test/configurationRoutes.test.mjs` scans every Dart source immediately within the custom feature directory to retain this boundary.

## Backend and dispatch audit

New authenticated endpoints:

- `GET /api/v1/llm-api-profiles/:id/model-prompts` → `{items:[{modelId,enabled,prompt}]}`
- `PUT /api/v1/llm-api-profiles/:id/model-prompts` → saved `{modelId,enabled,prompt}`

Model IDs must be nonempty, at most 512 characters, and have no surrounding whitespace; enabled must be boolean; prompt must be a string of at most 40,000 characters. Missing profiles return 404. Disabled or whitespace-only prompt content produces no injected message.

Text-generation dispatches audited under `server/src/`:

| Path | Model config selected | Injection |
|---|---|---|
| `app.mjs` legacy private/group messages | character's profile + effective model, including override | independent first system message |
| `jobs.mjs` durable private/group generation | each selected speaker's profile + effective model | independent first system message |
| `app.mjs` context summarization | same profile + effective model as the character being summarized | independent first system message before summarizer instruction |
| `app.mjs` model discovery | selected profile, GET `/models` | not a generation call; no message payload |
| `media.mjs` MiMo TTS | separate owner-scoped media config and character voice config, not an LLM API profile | intentionally unchanged; must not borrow unrelated LLM-profile prompt |
| `media.mjs` Latent image/status/poll/cancel | separate media-provider config, not an LLM API profile | intentionally unchanged; provider-specific image API is not a text model call |

Profile updates also preserve existing encrypted API keys and provider custom headers when omitted by the editor/default-model action.

## Migration and release requirements

- No manual SQL or dependency installation is required. Backend startup registers `modelPrompts.mjs` and performs additive `CREATE TABLE IF NOT EXISTS llm_model_prompts` with primary key `(profile_id, model_id)` and profile-delete cascade. Existing profiles, persona, memory, chat/history and encrypted secrets are not rewritten.
- Disk-backed automated coverage removes the new table to simulate a pre-feature database, starts the new backend, verifies prior character/profile data, saves prompt config, restarts again, reads it back, and verifies deletion cascade.
- Back up the live SQLite database and preserve the existing master key before release. Deploy the updated backend **before** the new client: older backends do not expose the prompt endpoints; the client fails closed on a prompt-load error rather than overwriting settings with a blank draft.
- Continue the existing single-process worker deployment policy. Keep existing DB/media volumes and master key. Rolling back the backend can leave the additive table in place; the old backend ignores it.
- No release, tag, commit, push, or deployment performed by this implementation task. Parent must review and perform release/version changes and runtime smoke checks.
- Existing untracked v0.1.3 deployment evidence is preserved. Concurrent icon/launcher asset work in the same checkout is outside this change and must not be accidentally discarded or attributed to this task.

## Verification

- `cd server && node --test`: **66 passed**, including actual outgoing payload checks for private/group, legacy/jobs, override/default and provider isolation, priority-before-persona, no history injection, exactly one injection, updates, disabled/empty states, summary private/group override isolation, validation, persistence and additive migration.
- `flutter test --no-pub test/features/yaojing_dajia`: **68 passed**.
- `dart analyze lib/features/yaojing_dajia test/features/yaojing_dajia`: **No issues found** after fixing brace-style diagnostics.
- `git diff --check`: passed.
- RED→GREEN captured for missing prompt endpoint; request injection; summary injection; page-only configuration audit; voice dialog removal; late voice save; character creation failed-save draft; invalid whitespace model IDs; provider-header preservation; and prompt load/retry concurrency. Additional regression cases were added for existing behavior without claiming that they were new failing slices.
- Widget tests cover narrow keyboard viewport, failed prompt/profile/selection writes, cancelled prompt edit, late prompt/voice completion, existing memory CRUD/late completion, avatar/media attribution, image-publication retry without regeneration, and existing group/chat flows. These are automated HTTP-boundary/widget tests, not a live external-provider or packaged-device release smoke test.
