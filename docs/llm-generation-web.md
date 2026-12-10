# LLM model generation and prompt templates

The model configuration section keeps connection credentials, model choice, model-scoped prompt, and generation parameters in one page-local workspace. Generation settings are scoped to API profile ID plus the selected actual model ID; model labels/families are display suggestions, never proof of upstream support.

## Generation parameters

- Each selected profile/model has a separate generation-parameter section and explicit **Save generation parameters** action. It uses the authenticated BFF routes defined in `llm-generation-api.md`; this document does not define alternate endpoints or payload shapes.
- Temperature, top-p, output token limit, frequency penalty, presence penalty and reasoning effort are optional. An unset field remains omitted and therefore uses the provider default; numeric zero is an explicit value. Saving is local configuration only and never sends a chat/test request.
- A request dialect is explicitly selected when saving. “OpenAI compatible” does not guarantee that a provider or model accepts an extension. Reasoning Off/minimal/low/medium/high may be chosen only with the upstream’s documented support; `providerDefault` omits the reasoning field. DeepSeek has a distinct mapping as specified by the API contract. Do not describe unsupported Off as effective.
- Parameter drafts remain in the current tab and keyed to profile/model. Failed saves retain a retryable draft; cancel clears only this section’s draft. Read failure leaves the connection, model, and prompt editors available and shows a retry for generation settings.

## Safe prompt-template catalog

- The authenticated, read-only template catalog is loaded from the BFF route specified in `llm-generation-api.md`. Templates must be neutral conversational persona/style examples, original or properly licensed, without jailbreak, safety-bypass, or explicit sexual content.
- Show the selected template’s full content as plain text (`textContent`/text nodes), never HTML. Display `modelPatterns`/family as narrow catalogue suggestions, not model guarantees.
- Selecting a template previews it but never changes the prompt by itself. If prompt text exists, offer explicit **Replace with selected template** or **Keep current draft**; only the replace action fills the unsaved prompt draft. The prompt remains separately saved by its existing per-model action. The catalogue never auto-enables the prompt or saves it.
- Catalog loading failure is inline and retryable and must not erase the prompt draft or block other profile controls.

## Acceptance coverage

`server/admin-test/settings-flat.test.mjs` exercises authenticated browser flows against the real admin BFF, intercepting only the documented new generation/catalog endpoints where the backend fixture may not be available. Verify read/write/readback, profile/model isolation, omitted defaults versus zero, template source text rendering, explicit replacement/keep, auth/secret omission, no external template resources or provider calls, failure retry, and responsive light/dark UI at 390/1440 px and 200% text. Screenshots are written to the test artifact directory. No deploy or paid provider call is part of verification.
