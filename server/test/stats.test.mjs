import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';

test('global statistics work when no filters are supplied', async () => {
  const app = await createApp({ dbPath: ':memory:', masterKey: Buffer.alloc(32, 3), setupToken: 'setup-test-token' });
  const bootstrap = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: 'setup-test-token', username: 'owner', password: 'a-long-test-password' } });
  const response = await app.inject({ method: 'GET', url: '/api/v1/stats', headers: { authorization: `Bearer ${bootstrap.json().accessToken}` } });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().apiRequests, 0);
  assert.equal(response.json().dialogueRounds, 0);
  assert.deepEqual(response.json().daily, []);
  await app.close();
});
