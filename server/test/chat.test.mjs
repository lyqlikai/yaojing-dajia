import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';

const masterKey = Buffer.alloc(32, 6);
const streamPayload = [
  'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n',
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n',
  'data: [DONE]\n\n',
].join('');

async function createReadyApp() {
  let upstreamRequest;
  const fetchImpl = async (url, options) => {
    upstreamRequest = { url, options };
    return new Response(streamPayload, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const app = await createApp({ dbPath: ':memory:', masterKey, setupToken: 'setup-test-token', fetchImpl, lookupFn: async () => [{ address: '203.0.113.10', family: 4 }] });
  const bootstrap = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: 'setup-test-token', username: 'owner', password: 'a-long-test-password' } });
  const token = bootstrap.json().accessToken; const headers = { authorization: `Bearer ${token}` };
  const profile = await app.inject({ method: 'POST', url: '/api/v1/llm-api-profiles', headers, payload: { name: 'Primary', baseUrl: 'https://api.example.com/v1', apiKey: 'server-only-secret', defaultModel: 'model-a' } });
  const character = await app.inject({ method: 'POST', url: '/api/v1/characters', headers, payload: { name: 'Aster', systemPrompt: 'A helpful roleplay companion.', llmProfileId: profile.json().id, userRelationship: 'friend' } });
  return { app, headers, character: character.json(), getRequest: () => upstreamRequest };
}

test('private chat uses the selected profile and streams/stores a response with provider usage', async () => {
  const { app, headers, character, getRequest } = await createReadyApp();
  const conversation = await app.inject({ method: 'POST', url: '/api/v1/conversations', headers, payload: { type: 'private', characterIds: [character.id] } });
  assert.equal(conversation.statusCode, 201);
  const response = await app.inject({ method: 'POST', url: `/api/v1/conversations/${conversation.json().id}/messages`, headers, payload: { content: 'Hi there', speakerId: character.id } });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['content-type'], /text\/event-stream/);
  assert.match(response.body, /"type":"delta","text":"hello"/);
  assert.match(response.body, /"type":"done"/);
  assert.equal(getRequest().url, 'https://api.example.com/v1/chat/completions');
  assert.equal(getRequest().options.headers.authorization, 'Bearer server-only-secret');
  assert.equal(JSON.parse(getRequest().options.body).model, 'model-a');
  const history = await app.inject({ method: 'GET', url: `/api/v1/conversations/${conversation.json().id}/messages`, headers });
  assert.equal(history.json().items.length, 2);
  assert.equal(history.json().items[0].content, 'Hi there');
  assert.equal(history.json().items[1].content, 'hello');
  const stats = await app.inject({ method: 'GET', url: '/api/v1/stats?characterId='+character.id, headers });
  assert.equal(stats.json().totalTokens, 12);
  await app.close();
});

test('generation overrides reject transport, model and context replacement', async () => {
  const { app, headers, character } = await createReadyApp();
  try {
    for (const generation of [{messages:[]}, {model:'wrong'}, {stream:false}, {temperature:99}, {max_tokens:-1}]) {
      const response = await app.inject({method:'PUT',url:`/api/v1/characters/${character.id}`,headers,payload:{generation}});
      assert.equal(response.statusCode,400,JSON.stringify(generation));
    }
    const valid = await app.inject({method:'PUT',url:`/api/v1/characters/${character.id}`,headers,payload:{generation:{temperature:0.8,top_p:0.9,max_tokens:512}}});
    assert.equal(valid.statusCode,200);
  } finally { await app.close(); }
});

test('group conversations require existing member characters and reject private speaker injection', async () => {
  const { app, headers, character } = await createReadyApp();
  const bad = await app.inject({ method: 'POST', url: '/api/v1/conversations', headers, payload: { type: 'group', characterIds: ['unknown'] } });
  assert.equal(bad.statusCode, 400);
  const conversation = await app.inject({ method: 'POST', url: '/api/v1/conversations', headers, payload: { type: 'group', characterIds: [character.id] } });
  assert.equal(conversation.statusCode, 201);
  const send = await app.inject({ method: 'POST', url: `/api/v1/conversations/${conversation.json().id}/messages`, headers, payload: { content: 'Hello', speakerId: 'unknown' } });
  assert.equal(send.statusCode, 403);
  await app.close();
});
