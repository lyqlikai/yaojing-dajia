# LLM generation settings API

All routes below are authenticated with the existing Bearer session. Settings are keyed by **API profile ID + actual model ID**; a character's `modelOverride` takes precedence over its profile default. No model-name inference is used.

## `GET /api/v1/llm-api-profiles/:id/model-generation`

Returns `{ "items": [{ "modelId": "vendor/model", "dialect": "openai-compatible", "parameters": { ... } }] }`. An unset model has no item and uses existing provider defaults. Supported `parameters`: `temperature` (0–2), `top_p` (0–1), `max_tokens` (integer 1–128000), `frequency_penalty` and `presence_penalty` (-2–2), and `reasoning_effort` (`providerDefault`, `off`, `minimal`, `low`, `medium`, `high`). Omitted properties remain omitted and numeric zero is meaningful.

## `PUT /api/v1/llm-api-profiles/:id/model-generation`

Body: `{ "modelId": "vendor/model", "dialect": "openai-compatible", "parameters": { "temperature": 0, "reasoning_effort": "providerDefault" } }`. Dialect must be explicitly selected (`openai-compatible`, `deepseek` or `gemini`). Unknown keys, invalid ranges, nonfinite values, and invalid effort values are rejected with HTTP 400 and do not change stored settings. The setting is optional; omitting it retains legacy payload behavior.

## Provider dialects

A profile carries its own `dialect` (`openai-compatible` by default, or `deepseek` / `gemini`); a per-model generation row overrides it for that model. That is how one profile can mix models on different wire formats.

`openai-compatible` and `deepseek` post to `{baseUrl}/chat/completions`.

`gemini` posts to the native Generative Language endpoint `{root}/v1beta/models/{model}:generateContent` (non-streaming) or `:streamGenerateContent?alt=sse` (streaming), where `{root}` is the stored base URL with any trailing `/v1` or `/v1beta` removed. Authentication uses the `x-goog-api-key` header, not `Authorization`; a stored `Authorization`/`x-goog-api-key` custom header is always dropped. OpenAI-style `messages` are converted into `contents` (assistant → `model`), consecutive same-role turns are merged, and all `system` turns become a single `systemInstruction`. `temperature` → `generationConfig.temperature`, `top_p` → `topP`, `max_tokens` → `maxOutputTokens`; `frequency_penalty` and `presence_penalty` are rejected for this dialect because the native API has no equivalent. `reasoning_effort` maps to `generationConfig.thinkingConfig.thinkingBudget` (`off`/`minimal` = 0, `low` = 1024, `medium` = 8192, `high` = 24576, `providerDefault` omits it). The thinking budget is drawn from the model's output budget, so a small `max_tokens` can produce an empty answer; whether `thinkingBudget: 0` is accepted is model-dependent. Model discovery for this dialect reads `{root}/v1beta/models` and strips the `models/` prefix.

OpenAI-compatible `reasoning_effort` is forwarded only when explicitly set (including `off`) and only applies when the configured gateway/model accepts that documented extension. `providerDefault` omits it. OpenAI's official API documents Chat Completions `reasoning_effort` for supported reasoning models, but supported values are model-dependent; this generic endpoint does not discover model capabilities. DeepSeek maps effort to its documented Chat Completions fields: `off` => `thinking.type=disabled`; `minimal`/`low` => enabled with effort `low`; `medium`/`high` => enabled with effort `high`; `providerDefault` omits settings; other values are rejected. Sources: [OpenAI reasoning guide](https://platform.openai.com/docs/guides/reasoning), [DeepSeek Thinking Mode](https://api-docs.deepseek.com/guides/thinking_mode/) and [Gemini thinking](https://ai.google.dev/gemini-api/docs/thinking). Generic compatibility is not a guarantee of upstream capability; configure only documented gateway support. No automatic retries or silent fallback occur.

## `GET /api/v1/llm-prompt-templates`

使用现有 Bearer 会话认证的只读模板目录。不带查询参数时返回 **50 条**：2 条内置 + 48 条导入（33 chat / 15 agent）。每条含 `id / name / description / modelPatterns / family / category / specificity / sourceLicense / content`；导入条目的 `source` 另外记录 `repo / commit / path / license / mode / contentSha256`。顶层 `meta` 含 `total / sourceRepo / sourceCommit / importedAt`。

`?model=<modelId>` 返回匹配当前模型的推荐，逐条添加 `matched: model | provider | universal`，先按 model → provider → universal 排序，再在同档中让 chat 排在 agent 前。空 `modelPatterns` 或 `*` 表示通用模板；未知模型仍返回所有通用模板。`meta.total` 始终代表完整目录条数，不是过滤后的条数。模型标记仅作推荐，不承诺提供方兼容性。

服务端、管理页与 Flutter 都保留导入正文，不做二次改写。预览按纯文本展示，不能作为 HTML 解析。选择模板后只填入可编辑草稿，不会自动启用或保存；已有草稿需明确确认替换。

## 导入与原文保真

```sh
cd server
node scripts/import-prompt-library.mjs \
  --source /home/ubuntu/prompt-library/jailbreaks \
  --commit da4396a87f77d0f70e2577c894a9c701819a0e5b
```

快照没有 `.git` 时必须明确提供完整 `--commit`，否则导入失败而不是写出无来源的目录。导入器仅以换行/首尾空白规范化结果作为去重键；被选中的正文保留其上游 UTF-8 原始字节（包括 CRLF 和末尾换行），`source.contentSha256` 为这些原始字节的 SHA-256。测试会比较目录 SHA-256；本机有上游快照时另逐条比对真实源文件。导入器的临时夹具测试同时覆盖 CRLF、末尾换行、别名去重与缺失 commit。
