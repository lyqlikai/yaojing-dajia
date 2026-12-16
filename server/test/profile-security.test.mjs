import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptSecret, decryptSecret } from '../src/security.mjs';
import { normalizeProfile, publicProfile } from '../src/llmProfile.mjs';

const key = Buffer.alloc(32, 7);

test('encrypts secrets with a fresh nonce and decrypts them only with the right master key', () => {
  const a = encryptSecret('sk-test-value', key);
  const b = encryptSecret('sk-test-value', key);
  assert.notEqual(a, b);
  assert.equal(decryptSecret(a, key), 'sk-test-value');
  assert.throws(() => decryptSecret(a, Buffer.alloc(32, 8)));
});

test('rejects non-HTTPS remote LLM endpoints', () => {
  assert.throws(() => normalizeProfile({
    name: 'Bad endpoint',
    baseUrl: 'http://api.example.com/v1',
    apiKey: 'secret',
  }), /HTTPS/);
});

test('normalizes profile URLs and never exposes API keys in public profile objects', () => {
  const profile = normalizeProfile({
    name: 'Main API',
    baseUrl: 'https://api.example.com/v1/',
    apiKey: 'secret',
    defaultModel: 'model-a',
  });
  assert.equal(profile.baseUrl, 'https://api.example.com/v1');
  assert.equal(profile.defaultModel, 'model-a');
  const safe = publicProfile(profile);
  assert.match(safe.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual({ ...safe, id: undefined }, {
    id: undefined,
    name: 'Main API',
    baseUrl: 'https://api.example.com/v1',
    defaultModel: 'model-a',
    dialect: 'openai-compatible',
    hasApiKey: true,
    apiKeyPreview: '••••••',
  });
  assert.equal(JSON.stringify(safe).includes('secret'), false);
});

test('rejects empty profile names and API keys', () => {
  assert.throws(() => normalizeProfile({ name: '', baseUrl: 'https://api.example.com', apiKey: 'x' }), /name/i);
  assert.throws(() => normalizeProfile({ name: 'API', baseUrl: 'https://api.example.com', apiKey: '' }), /API key/i);
});
