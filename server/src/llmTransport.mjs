// Provider transport adapters for chat completions.
//
// Two wire formats are supported:
//   - 'openai-compatible' / 'deepseek': OpenAI Chat Completions wire format
//     ({base}/chat/completions, SSE deltas, choices[].delta.content).
//   - 'gemini': Google Generative Language wire format
//     ({root}/v1beta/models/{id}:generateContent|streamGenerateContent?alt=sse).
//
// The dialect is always chosen explicitly by configuration. Nothing here infers
// a provider from the model name, and nothing silently rewrites unsupported
// parameters.

export const DIALECTS = ['openai-compatible', 'deepseek', 'gemini'];

/** Strip a trailing API version segment so a Gemini root can be built from a stored base URL. */
export function geminiRoot(baseUrl) {
  let root = String(baseUrl).replace(/\/+$/, '');
  root = root.replace(/\/(?:v1beta|v1)$/, '');
  return root;
}

export function geminiModelId(model) {
  const raw = String(model ?? '').trim();
  return raw.startsWith('models/') ? raw.slice('models/'.length) : raw;
}

export function geminiEndpoint(baseUrl, model, stream) {
  const id = geminiModelId(model);
  if (!id) throw new Error('A Gemini model ID is required.');
  const suffix = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  return `${geminiRoot(baseUrl)}/v1beta/models/${encodeURIComponent(id)}:${suffix}`;
}

/** Provider-identifying headers must never be supplied by stored custom headers. */
function sanitizedHeaders(customHeaders, blocked = []) {
  const headers = {};
  const banned = new Set(['host', 'authorization', 'content-length', 'connection', ...blocked]);
  for (const [name, value] of Object.entries(customHeaders ?? {})) {
    if (banned.has(name.toLowerCase())) continue;
    headers[name] = value;
  }
  return headers;
}

function geminiRole(role) {
  return role === 'assistant' ? 'model' : 'user';
}

/**
 * Convert OpenAI-style messages into Gemini `contents` + `systemInstruction`.
 * Consecutive turns with the same role are merged; system turns are lifted out.
 */
export function geminiContents(messages) {
  const systemParts = [];
  const contents = [];
  for (const message of messages ?? []) {
    const text = typeof message?.content === 'string' ? message.content : '';
    if (!text) continue;
    if (message.role === 'system') {
      systemParts.push(text);
      continue;
    }
    const role = geminiRole(message.role);
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push({ text });
    else contents.push({ role, parts: [{ text }] });
  }
  return {
    contents,
    ...(systemParts.length ? { systemInstruction: { parts: systemParts.map(text => ({ text })) } } : {}),
  };
}

const THINKING_BUDGETS = { off: 0, minimal: 0, low: 1024, medium: 8192, high: 24576 };

/** Translate stored generation settings into a Gemini generationConfig. */
export function geminiGenerationConfig(parameters = {}) {
  const config = {};
  if (typeof parameters.temperature === 'number') config.temperature = parameters.temperature;
  if (typeof parameters.top_p === 'number') config.topP = parameters.top_p;
  if (typeof parameters.max_tokens === 'number') config.maxOutputTokens = parameters.max_tokens;
  const effort = parameters.reasoning_effort;
  if (effort && effort !== 'providerDefault' && Object.hasOwn(THINKING_BUDGETS, effort)) {
    config.thinkingConfig = { thinkingBudget: THINKING_BUDGETS[effort] };
  }
  return config;
}

/**
 * Build the outbound HTTP request for one chat completion.
 * `parameters` are the already-resolved generation settings (per model).
 */
export function buildChatRequest({ dialect, baseUrl, model, apiKey, customHeaders, messages, parameters = {}, stream }) {
  if (dialect === 'gemini') {
    const body = { ...geminiContents(messages) };
    const generationConfig = geminiGenerationConfig(parameters);
    if (Object.keys(generationConfig).length) body.generationConfig = generationConfig;
    return {
      url: geminiEndpoint(baseUrl, model, stream),
      init: {
        method: 'POST',
        redirect: 'error',
        headers: {
          ...sanitizedHeaders(customHeaders, ['x-goog-api-key', 'x-goog-api-client']),
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
          ...(stream ? { accept: 'text/event-stream' } : {}),
        },
        body: JSON.stringify(body),
      },
    };
  }
  const body = { model, messages, stream: Boolean(stream) };
  if (stream) body.stream_options = { include_usage: true };
  Object.assign(body, parameters);
  return {
    url: `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`,
    init: {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...sanitizedHeaders(customHeaders),
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        ...(stream ? { accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify(body),
    },
  };
}

/** Normalize a non-streaming provider payload into {text, usage}. */
export function parseCompletion(dialect, payload) {
  if (dialect === 'gemini') {
    const candidate = payload?.candidates?.[0];
    const text = (candidate?.content?.parts ?? [])
      .filter(part => part && part.thought !== true)
      .map(part => (typeof part.text === 'string' ? part.text : ''))
      .join('');
    const usage = payload?.usageMetadata ?? {};
    return {
      text,
      finishReason: candidate?.finishReason ?? null,
      usage: {
        promptTokens: usage.promptTokenCount ?? null,
        completionTokens: usage.candidatesTokenCount ?? null,
        totalTokens: usage.totalTokenCount ?? null,
      },
    };
  }
  const choice = payload?.choices?.[0];
  return {
    text: choice?.message?.content ?? '',
    finishReason: choice?.finish_reason ?? null,
    usage: {
      promptTokens: payload?.usage?.prompt_tokens ?? null,
      completionTokens: payload?.usage?.completion_tokens ?? null,
      totalTokens: payload?.usage?.total_tokens ?? null,
    },
  };
}

/**
 * Stateful line decoder for streaming responses. `push(line)` returns
 * {text?, usage?} contributions for one SSE line (or ''.split line).
 */
export function createStreamDecoder(dialect) {
  let usage = {};
  let finishReason = null;
  return {
    push(line) {
      if (typeof line !== 'string' || !line.startsWith('data:')) return null;
      const raw = line.slice(5).trim();
      if (!raw || raw === '[DONE]') return null;
      let data;
      try { data = JSON.parse(raw); } catch { return null; }
      if (dialect === 'gemini') {
        if (data.usageMetadata) {
          usage = {
            promptTokens: data.usageMetadata.promptTokenCount ?? usage.promptTokens ?? null,
            completionTokens: data.usageMetadata.candidatesTokenCount ?? usage.completionTokens ?? null,
            totalTokens: data.usageMetadata.totalTokenCount ?? usage.totalTokens ?? null,
          };
        }
        const candidate = data.candidates?.[0];
        if (candidate?.finishReason) finishReason = candidate.finishReason;
        const text = (candidate?.content?.parts ?? [])
          .filter(part => part && part.thought !== true)
          .map(part => (typeof part.text === 'string' ? part.text : ''))
          .join('');
        if (!text && !candidate?.finishReason) return null;
        return { text, finishReason: candidate?.finishReason ?? null };
      }
      if (data.usage) {
        usage = {
          promptTokens: data.usage.prompt_tokens ?? null,
          completionTokens: data.usage.completion_tokens ?? null,
          totalTokens: data.usage.total_tokens ?? null,
        };
      }
      for (const choice of data.choices ?? []) {
        if (choice?.finish_reason) finishReason = choice.finish_reason;
      }
      let text = '';
      for (const choice of data.choices ?? []) {
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta) text += delta;
      }
      return text || finishReason ? { text, finishReason } : null;
    },
    get usage() { return usage; },
    get finishReason() { return finishReason; },
  };
}

/** Read a Gemini-shaped or OpenAI-shaped `{data:[{id}]}` model listing. */
export function parseModelList(dialect, payload) {
  if (dialect === 'gemini' && Array.isArray(payload?.models)) {
    return payload.models
      .map(item => (typeof item?.name === 'string' ? item.name.replace(/^models\//, '') : null))
      .filter(Boolean)
      .map(id => ({ id, name: id }));
  }
  if (Array.isArray(payload?.data)) {
    return payload.data
      .filter(item => typeof item?.id === 'string')
      .map(item => ({ id: item.id, name: item.name ?? item.id }));
  }
  return [];
}
