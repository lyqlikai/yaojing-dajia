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
