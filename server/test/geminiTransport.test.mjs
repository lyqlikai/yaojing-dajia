import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import {
  geminiEndpoint,
  geminiContents,
  geminiGenerationConfig,
  buildChatRequest,
  createStreamDecoder,
  parseCompletion,
} from '../src/llmTransport.mjs';

const masterKey = Buffer.alloc(32, 8);
const lookupFn = async () => [{ address: '203.0.113.10', family: 4 }];

const geminiFrame = (parts, extra = {}) => `data: ${JSON.stringify({ candidates: [{ content: { parts }, ...extra }] })}\n\n`;
const geminiSse = (...events) => events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('');

test('gemini endpoint derives the native path and strips a stored API version', () => {
  assert.equal(
    geminiEndpoint('https://anyrouter.top/v1', 'gemini-4-neon', true),
    'https://anyrouter.top/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse',
  );
  assert.equal(
    geminiEndpoint('https://anyrouter.top', 'models/gemini-4-neon', false),
    'https://anyrouter.top/v1beta/models/gemini-4-neon:generateContent',
  );
  assert.throws(() => geminiEndpoint('https://anyrouter.top', '', false));
});

test('gemini contents lift system turns and merge consecutive roles', () => {
  const { contents, systemInstruction } = geminiContents([
    { role: 'system', content: 'A' },
    { role: 'system', content: 'B' },
    { role: 'user', content: 'u1' },
    { role: 'user', content: 'u2' },
    { role: 'assistant', content: 'a1' },
    { role: 'user', content: 'u3' },
  ]);
  assert.deepEqual(systemInstruction, { parts: [{ text: 'A' }, { text: 'B' }] });
  assert.deepEqual(contents, [
    { role: 'user', parts: [{ text: 'u1' }, { text: 'u2' }] },
    { role: 'model', parts: [{ text: 'a1' }] },
    { role: 'user', parts: [{ text: 'u3' }] },
  ]);
});

test('gemini generation config maps sampling and reasoning, dropping unsupported fields', () => {
  assert.deepEqual(
    geminiGenerationConfig({ temperature: 0, top_p: 0.9, max_tokens: 100, reasoning_effort: 'off', frequency_penalty: 1 }),
    { temperature: 0, topP: 0.9, maxOutputTokens: 100, thinkingConfig: { thinkingBudget: 0 } },
  );
  assert.deepEqual(geminiGenerationConfig({ reasoning_effort: 'providerDefault' }), {});
  assert.deepEqual(geminiGenerationConfig({ reasoning_effort: 'medium' }), { thinkingConfig: { thinkingBudget: 8192 } });
});

test('gemini request uses header auth, never the stored authorization header', () => {
  const { url, init } = buildChatRequest({
    dialect: 'gemini',
    baseUrl: 'https://anyrouter.top/v1',
    model: 'gemini-4-neon',
    apiKey: 'server-key',
    customHeaders: { authorization: 'planted', 'x-custom': 'kept' },
    messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }],
    parameters: { temperature: 0.4 },
    stream: true,
  });
  assert.match(url, /:streamGenerateContent\?alt=sse$/);
  assert.equal(init.headers['x-goog-api-key'], 'server-key');
  assert.equal(init.headers.authorization, undefined);
  assert.equal(init.headers['x-custom'], 'kept');
  const body = JSON.parse(init.body);
  assert.deepEqual(body.systemInstruction, { parts: [{ text: 'sys' }] });
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: 'hi' }] }]);
  assert.deepEqual(body.generationConfig, { temperature: 0.4 });
});

test('gemini stream decoder skips thought parts and keeps usage and finish reason', () => {
  const decoder = createStreamDecoder('gemini');
  assert.equal(decoder.push(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }] } }] })}`), null);
  const first = decoder.push(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hel' }] } }] })}`);
  assert.equal(first.text, 'Hel');
  const last = decoder.push(`data: ${JSON.stringify({
    candidates: [{ content: { parts: [{ text: 'lo' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 9 },
  })}`);
  assert.equal(last.text, 'lo');
  assert.equal(last.finishReason, 'STOP');
  assert.deepEqual(decoder.usage, { promptTokens: 5, completionTokens: 2, totalTokens: 9 });
  assert.equal(decoder.finishReason, 'STOP');
});

test('openai stream decoder still understands choices deltas', () => {
  const decoder = createStreamDecoder('openai-compatible');
  const first = decoder.push(`data: ${JSON.stringify({ choices: [{ delta: { content: 'hey' } }] })}`);
  assert.equal(first.text, 'hey');
  decoder.push(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } })}`);
  assert.equal(decoder.finishReason, 'stop');
  assert.deepEqual(decoder.usage, { promptTokens: 3, completionTokens: 1, totalTokens: 4 });
});

test('gemini completion parser joins visible parts only', () => {
  const completion = parseCompletion('gemini', {
    candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: 'answer' }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1, totalTokenCount: 5 },
  });
  assert.equal(completion.text, 'answer');
  assert.deepEqual(completion.usage, { promptTokens: 4, completionTokens: 1, totalTokens: 5 });
});

async function fixture(t, { dialect = 'gemini', fetchImpl }) {
  const app = await createApp({ dbPath: ':memory:', masterKey, setupToken: 'setup-test-token', fetchImpl, lookupFn });
  t.after(() => app.close());
  const setup = await app.inject({
    method: 'POST',
    url: '/api/v1/setup',
    payload: { setupToken: 'setup-test-token', username: 'owner', password: 'a-long-test-password' },
  });
  const headers = { authorization: `Bearer ${setup.json().accessToken}` };
  const profile = await app.inject({
    method: 'POST',
    url: '/api/v1/llm-api-profiles',
    headers,
    payload: { name: 'AnyRouter', baseUrl: 'https://anyrouter.top/v1', apiKey: 'anyrouter-secret', defaultModel: 'gemini-4-neon', dialect },
  });
  const character = await app.inject({
    method: 'POST',
    url: '/api/v1/characters',
    headers,
    payload: { name: 'Nova', systemPrompt: 'Be Nova.', llmProfileId: profile.json().id },
  });
  const conversation = await app.inject({
    method: 'POST',
    url: '/api/v1/conversations',
    headers,
    payload: { type: 'private', characterIds: [character.json().id] },
  });
  return { app, headers, profile: profile.json(), character: character.json(), conversationId: conversation.json().id };
}

test('gemini profile stores the dialect and never returns the key', async t => {
  const { app, headers, profile } = await fixture(t, { fetchImpl: async () => new Response('{}') });
  assert.equal(profile.dialect, 'gemini');
  assert.equal(profile.hasApiKey, true);
  const list = await app.inject({ method: 'GET', url: '/api/v1/llm-api-profiles', headers });
  assert.equal(list.json().items[0].dialect, 'gemini');
  assert.equal(JSON.stringify(list.json()).includes('anyrouter-secret'), false);
});

test('private chat on a gemini profile calls the native streaming endpoint and stores the text', async t => {
  const calls = [];
  const { app, headers, character, conversationId } = await fixture(t, {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(geminiSse(
        { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }] } }] },
        { candidates: [{ content: { parts: [{ text: '你好' }] } }] },
        {
          candidates: [{ content: { parts: [{ text: '呀' }] }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 3, totalTokenCount: 14 },
        },
      ), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/conversations/${conversationId}/messages`,
    headers,
    payload: { content: '你好', speakerId: character.id },
  });
  assert.equal(response.statusCode, 200);
  assert.match(response.body, /"type":"delta","text":"你好"/);
  assert.doesNotMatch(response.body, /thinking/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://anyrouter.top/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse');
  assert.equal(calls[0].options.headers['x-goog-api-key'], 'anyrouter-secret');
  assert.equal(calls[0].options.headers.authorization, undefined);
  const body = JSON.parse(calls[0].options.body);
  assert.equal(body.contents.at(-1).parts[0].text, '你好');
  assert.match(body.systemInstruction.parts[0].text, /Be Nova\./);
  const history = await app.inject({ method: 'GET', url: `/api/v1/conversations/${conversationId}/messages`, headers });
  assert.equal(history.json().items.at(-1).content, '你好呀');
  const stats = await app.inject({ method: 'GET', url: `/api/v1/stats?characterId=${character.id}`, headers });
  assert.equal(stats.json().totalTokens, 14);
});

test('a per-model gemini setting overrides an openai-compatible profile default', async t => {
  const calls = [];
  const { app, headers, profile, character, conversationId } = await fixture(t, {
    dialect: 'openai-compatible',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(geminiSse(
        { candidates: [{ content: { parts: [{ text: 'native' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } },
      ), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const saved = await app.inject({
    method: 'PUT',
    url: `/api/v1/llm-api-profiles/${profile.id}/model-generation`,
    headers,
    payload: { modelId: 'gemini-4-neon', dialect: 'gemini', parameters: { temperature: 0, max_tokens: 256, reasoning_effort: 'off' } },
  });
  assert.equal(saved.statusCode, 200);
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/conversations/${conversationId}/messages`,
    headers,
    payload: { content: 'hi', speakerId: character.id },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(calls[0].url, 'https://anyrouter.top/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse');
  const body = JSON.parse(calls[0].options.body);
  assert.deepEqual(body.generationConfig, { temperature: 0, maxOutputTokens: 256, thinkingConfig: { thinkingBudget: 0 } });
});

test('gemini model generation rejects unsupported penalty fields and keeps zero', async t => {
  const { app, headers, profile } = await fixture(t, { fetchImpl: async () => new Response('{}') });
  const rejected = await app.inject({
    method: 'PUT',
    url: `/api/v1/llm-api-profiles/${profile.id}/model-generation`,
    headers,
    payload: { modelId: 'gemini-4-neon', dialect: 'gemini', parameters: { frequency_penalty: 0.5 } },
  });
  assert.equal(rejected.statusCode, 400);
  const zero = await app.inject({
    method: 'PUT',
    url: `/api/v1/llm-api-profiles/${profile.id}/model-generation`,
    headers,
    payload: { modelId: 'gemini-4-neon', dialect: 'gemini', parameters: { temperature: 0, reasoning_effort: 'off' } },
  });
  assert.equal(zero.statusCode, 200);
  const read = await app.inject({ method: 'GET', url: `/api/v1/llm-api-profiles/${profile.id}/model-generation`, headers });
  assert.deepEqual(read.json().items[0].parameters, { temperature: 0, reasoning_effort: 'off' });
});

test('gemini model discovery reads the native model listing', async t => {
  const { app, headers, profile } = await fixture(t, {
    fetchImpl: async (url) => {
      assert.equal(url, 'https://anyrouter.top/v1beta/models?pageSize=1000');
      return new Response(JSON.stringify({ models: [{ name: 'models/gemini-4-neon' }, { name: 'models/gemini-4-carbon' }] }), { headers: { 'content-type': 'application/json' } });
    },
  });
  const models = await app.inject({ method: 'GET', url: `/api/v1/llm-api-profiles/${profile.id}/models`, headers });
  assert.equal(models.statusCode, 200);
  assert.deepEqual(models.json().items.map(item => item.id), ['gemini-4-neon', 'gemini-4-carbon']);
});

test('durable gemini jobs stream through the native endpoint', async t => {
  const calls = [];
  const { app, headers, character, conversationId } = await fixture(t, {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(geminiSse(
        { candidates: [{ content: { parts: [{ text: 'job' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1, totalTokenCount: 3 } },
      ), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const accepted = await app.inject({
    method: 'POST',
    url: `/api/v1/conversations/${conversationId}/jobs`,
    headers: { ...headers, 'idempotency-key': 'gemini-job-1' },
    payload: { content: 'hi' },
  });
  assert.equal(accepted.statusCode, 202);
  const jobId = accepted.json().jobId;
  let job;
  for (let i = 0; i < 200; i++) {
    const read = await app.inject({ method: 'GET', url: `/api/v1/jobs/${jobId}`, headers });
    job = read.json();
    if (['succeeded', 'failed', 'cancelled', 'uncertain'].includes(job.status)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(job.status, 'succeeded');
  assert.equal(calls[0].url, 'https://anyrouter.top/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse');
  const body = JSON.parse(calls[0].options.body);
  assert.match(body.systemInstruction.parts[0].text, /Be Nova\./);
  assert.equal(body.contents.at(-1).parts[0].text, 'hi');
  assert.equal(job.members.find(member => member.characterId === character.id).text, 'job');
});
