# LLM generation controls and safe prompt templates (Flutter)

This page records the Flutter flat-settings behavior for the contract in [`llm-generation-api.md`](llm-generation-api.md). The connection profile, explicit model discovery/manual IDs, model-specific prompt, generation parameters, and safe template picker remain inline in the existing workspace; no child route or modal is added.

## Model generation parameters

- The selected profile and exact model ID scope the load and save. `GET`/`PUT /api/v1/llm-api-profiles/:id/model-generation` use `{modelId, dialect, parameters}`; generation settings have their own explicit save button and are independent from prompt saving.
- Dialect must be chosen explicitly (OpenAI-compatible or DeepSeek); the UI never infers it from a model name. Optional numeric values are independently editable; blank means omitted/provider default, while `0` remains an explicit value. Limits are enforced by the service contract: temperature 0–2, top_p 0–1, max_tokens integer 1–128000, frequency_penalty and presence_penalty -2–2.
- `providerDefault` omits `reasoning_effort`. The current API does not expose model-specific reasoning capability metadata, so Flutter does not offer or assert support for `off`/other effort levels for an unknown model. Existing stored values are not inferred from the model name. Provider-specific semantics and lack of silent fallback are documented in the API contract.
- A failed initial read leaves the model editor unavailable/retryable instead of submitting blank defaults. Failed writes retain the in-memory model draft. These settings do not trigger a generation request.

## Prompt template catalog

- The workspace reads the authenticated read-only `/api/v1/llm-prompt-templates` catalog. Template `content` is displayed as plain text and only ever copied into the currently selected model's prompt draft; no HTML rendering, model call, auto-enable, or auto-save occurs.
- The picker applies `modelPatterns` to the actual selected model ID, and presents the template's name/description and content for preview. Selecting a template does not replace the draft immediately. Filling an empty draft is explicit; replacing non-empty content requires a separate confirmation. Keeping the current draft or canceling leaves it intact.
- Catalog failure/empty results do not substitute a guessed or hardcoded prompt. Prompt saving remains a distinct action from generation-parameter saving.

## Scope and verification

No server, web, release, deployment, or paid-provider behavior is changed by this Flutter feature. API profile secrets remain outside the generation settings payload; existing write-only key/custom-header omission semantics are unchanged. Tests cover request encoding, explicit zero/off codec behavior, model pattern matching, template preview/fill/replace confirmation, and separation from prompt persistence. See test output and visual verification recorded with the corresponding change; widget tests are not a substitute for visual acceptance.
