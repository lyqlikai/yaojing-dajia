import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';

const masterKey = Buffer.alloc(32, 3);
async function setupApp() {
  const app = await createApp({ dbPath: ':memory:', masterKey, setupToken: 'setup-test-token' });
  const bootstrap = await app.inject({
    method: 'POST', url: '/api/v1/setup',
    payload: { setupToken: 'setup-test-token', username: 'owner', password: 'a-long-test-password' },
  });
  assert.equal(bootstrap.statusCode, 201);
  return { app, token: bootstrap.json().accessToken };
}

test('first-run setup is token protected and can happen only once', async () => {
  const app = await createApp({ dbPath: ':memory:', masterKey, setupToken: 'setup-test-token' });
  const bad = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: 'wrong', username: 'owner', password: 'a-long-test-password' } });
  assert.equal(bad.statusCode, 403);
  const good = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: 'setup-test-token', username: 'owner', password: 'a-long-test-password' } });
  assert.equal(good.statusCode, 201);
  const duplicate = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: 'setup-test-token', username: 'owner2', password: 'a-long-test-password' } });
  assert.equal(duplicate.statusCode, 409);
  await app.close();
});

test('saved LLM API profiles are reusable and never return their API key', async () => {
  const { app, token } = await setupApp();
  const response = await app.inject({
    method: 'POST', url: '/api/v1/llm-api-profiles',
    headers: { authorization: `Bearer ${token}` },
    payload: { name: 'Primary', baseUrl: 'https://api.example.com/v1', apiKey: 'secret-api-key', defaultModel: 'test-model' },
  });
  assert.equal(response.statusCode, 201);
  const profile = response.json();
  assert.equal(profile.name, 'Primary');
  assert.equal(profile.hasApiKey, true);
  assert.equal(profile.defaultModel, 'test-model');
  assert.equal(JSON.stringify(profile).includes('secret-api-key'), false);
  const listed = await app.inject({ method: 'GET', url: '/api/v1/llm-api-profiles', headers: { authorization: `Bearer ${token}` } });
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.json().items.length, 1);
  assert.equal(JSON.stringify(listed.json()).includes('secret-api-key'), false);
  await app.close();
});

test('model discovery appends models to an OpenAI-compatible /v1 base URL', async () => {
  const providerRequests = [];
  const app = await createApp({
    dbPath: ':memory:',
    masterKey,
    setupToken: 'setup-test-token',
    lookupFn: async () => [{ address: '203.0.113.10', family: 4 }],
    fetchImpl: async (url, options) => {
      providerRequests.push({ url: String(url), options });
      return { ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-4o-mini' }] }) };
    },
  });
  const bootstrap = await app.inject({
    method: 'POST', url: '/api/v1/setup',
    payload: { setupToken: 'setup-test-token', username: 'owner', password: 'a-long-test-password' },
  });
  const headers = { authorization: `Bearer ${bootstrap.json().accessToken}` };
  const profile = await app.inject({
    method: 'POST', url: '/api/v1/llm-api-profiles', headers,
    payload: { name: 'OpenAI', baseUrl: 'https://api.example.com/v1', apiKey: 'fake-key', defaultModel: 'old' },
  });
  const response = await app.inject({
    method: 'GET', url: `/api/v1/llm-api-profiles/${profile.json().id}/models`, headers,
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().items, [{ id: 'gpt-4o-mini', name: 'gpt-4o-mini' }]);
  assert.equal(providerRequests[0].url, 'https://api.example.com/v1/models');
  assert.equal(providerRequests[0].options.headers.authorization, 'Bearer fake-key');
  await app.close();
});

test('characters may be saved without an LLM profile and linked later', async () => {
  const app = await createApp({ dbPath: ':memory:', masterKey: Buffer.alloc(32, 3), setupToken: 'setup-test-token' });
  const bootstrap = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: 'setup-test-token', username: 'owner', password: 'a-long-test-password' } });
  const headers = { authorization: `Bearer ${bootstrap.json().accessToken}` };
  const created = await app.inject({ method: 'POST', url: '/api/v1/characters', headers, payload: { name: 'Draft fairy' } });
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().llmProfileId, null);
  const profile = await app.inject({ method: 'POST', url: '/api/v1/llm-api-profiles', headers, payload: { name: 'Primary', baseUrl: 'https://api.example.com/v1', apiKey: 'fake-key', defaultModel: 'first' } });
  const linked = await app.inject({ method: 'PUT', url: `/api/v1/characters/${created.json().id}`, headers, payload: { llmProfileId: profile.json().id } });
  assert.equal(linked.statusCode, 200);
  assert.equal(linked.json().llmProfileId, profile.json().id);
  await app.close();
});

test('characters select a centrally configured LLM profile and prevent deleting an in-use profile', async () => {
  const { app, token } = await setupApp();
  const headers = { authorization: `Bearer ${token}` };
  const profileRes = await app.inject({ method: 'POST', url: '/api/v1/llm-api-profiles', headers, payload: { name: 'Shared', baseUrl: 'https://api.example.com/v1', apiKey: 'secret-api-key', defaultModel: 'model-a' } });
  const profileId = profileRes.json().id;
  const characterRes = await app.inject({ method: 'POST', url: '/api/v1/characters', headers, payload: { name: 'Aster', systemPrompt: 'A friendly character.', llmProfileId: profileId } });
  assert.equal(characterRes.statusCode, 201);
  assert.equal(characterRes.json().llmProfileId, profileId);
  assert.equal(characterRes.json().effectiveModel, 'model-a');
  const deleteRes = await app.inject({ method: 'DELETE', url: `/api/v1/llm-api-profiles/${profileId}`, headers });
  assert.equal(deleteRes.statusCode, 409);
  assert.equal(deleteRes.json().referencingCharacters[0].name, 'Aster');
  await app.close();
});

test('protected APIs reject requests without an application session', async () => {
  const app = await createApp({ dbPath: ':memory:', masterKey, setupToken: 'setup-test-token' });
  const response = await app.inject({ method: 'GET', url: '/api/v1/llm-api-profiles' });
  assert.equal(response.statusCode, 401);
  await app.close();
});
