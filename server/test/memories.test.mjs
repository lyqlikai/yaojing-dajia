import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';

async function fixture(t, { persistent = false } = {}) {
  const requests = [];
  const dir = persistent ? mkdtempSync(join(tmpdir(), 'memory-test-')) : null;
  const dbPath = dir ? join(dir, 'test.sqlite') : ':memory:';
  const app = await createApp({ dbPath, masterKey: Buffer.alloc(32, 7), setupToken: 'memory-test-setup-token',
    lookupFn: async () => [{ address: '203.0.113.10', family: 4 }],
    fetchImpl: async (url, options) => {
      requests.push({ url, ...JSON.parse(options.body) });
      return new Response('data: {"choices":[{"delta":{"content":"hello"}}],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  t.after(async () => { await app.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });
  const setup = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: {
    setupToken: 'memory-test-setup-token', username: 'owner', password: 'memory-test-password',
  } });
  assert.equal(setup.statusCode, 201);
  const headers = { authorization: ['Bearer', setup.json().accessToken].join(' ') };
  const call = async (method, url, payload) => app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
  const profile = await call('POST', '/api/v1/llm-api-profiles', { name: 'Test', baseUrl: 'https://api.example.com/v1', apiKey: 'test-only-placeholder', defaultModel: 'test-model' });
  assert.equal(profile.statusCode, 201);
  const characters = [];
  for (const name of ['Aster', 'Birch', 'Cedar']) {
    const result = await call('POST', '/api/v1/characters', { name, llmProfileId: profile.json().id });
    assert.equal(result.statusCode, 201);
    characters.push(result.json());
  }
  const [character, other, outsider] = characters;
  const conversation = async (type, characterIds) => {
    const result = await call('POST', '/api/v1/conversations', { type, characterIds });
    assert.equal(result.statusCode, 201);
    return result.json();
  };
  const privateChat = await conversation('private', [character.id]);
  const group = await conversation('group', [character.id, other.id]);
  const otherGroup = await conversation('group', [character.id, other.id]);
  const foreignGroup = await conversation('group', [outsider.id]);
  const url = `/api/v1/characters/${character.id}/memories`;
  return { app, call, requests, character, other, outsider, privateChat, group, otherGroup, foreignGroup, url, dbPath };
}

test('authenticated character memory CRUD retains soft-deleted rows without exposing them', async (t) => {
  const { app, call, url, dbPath, other } = await fixture(t, { persistent: true });
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    const response = await app.inject({ method, url: method === 'PUT' || method === 'DELETE' ? `${url}/missing` : url });
    assert.equal(response.statusCode, 401);
  }
  assert.equal((await call('GET', '/api/v1/characters/missing/memories')).statusCode, 404);
  const created = await call('POST', url, { scope: 'private', content: '  Likes tea  ', pinned: true });
  assert.equal(created.statusCode, 201);
  const memory = created.json();
  assert.equal(memory.content, 'Likes tea');
  assert.equal(memory.scope, 'private');
  assert.equal(memory.pinned, true);
  assert.equal(memory.conversationId, null);
  assert.ok(memory.id && memory.createdAt && memory.updatedAt);
  assert.equal((await call('GET', url)).json().items.length, 1);
  assert.equal((await call('PUT', `/api/v1/characters/${other.id}/memories/${memory.id}`, { content: 'stolen' })).statusCode, 404);
  assert.equal((await call('DELETE', `/api/v1/characters/${other.id}/memories/${memory.id}`)).statusCode, 404);
  const updated = await call('PUT', `${url}/${memory.id}`, { content: 'Likes green tea', pinned: false });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.json().content, 'Likes green tea');
  assert.equal(updated.json().scope, 'private');
  assert.equal(updated.json().pinned, false);
  assert.equal((await call('DELETE', `${url}/${memory.id}`)).statusCode, 200);
  assert.deepEqual((await call('GET', url)).json(), { items: [] });
  assert.equal((await call('PUT', `${url}/${memory.id}`, { content: 'revive' })).statusCode, 404);
  assert.equal((await call('DELETE', `${url}/${memory.id}`)).statusCode, 404);
  const db = new Database(dbPath, { readonly: true });
  try {
    const row = db.prepare('SELECT content,deleted_at FROM memories WHERE id=?').get(memory.id);
    assert.equal(row.content, 'Likes green tea');
    assert.ok(row.deleted_at);
  } finally { db.close(); }
});

test('memory scope and source validation enforce character conversation membership on writes and contextual lists', async (t) => {
  const { call, url, character, privateChat, group, otherGroup, foreignGroup } = await fixture(t);
  for (const payload of [
    {}, { scope: 'secret', content: 'bad' }, { scope: 'private', content: '' },
    { scope: 'private', content: '   ' }, { scope: 'private', content: 2 },
    { scope: 'private', content: 'x'.repeat(8001) }, { scope: 'private', content: 'x', pinned: 'false' },
    { scope: 'group', content: 'x' }, { scope: 'group', content: 'x', conversationId: privateChat.id },
    { scope: 'private', content: 'x', conversationId: group.id },
    { scope: 'shared', content: 'x', conversationId: group.id },
    { scope: 'group', content: 'x', conversationId: foreignGroup.id },
    { scope: 'group', content: 'x', conversationId: 'missing' },
    { scope: 'private', content: 'x', sourceMessageId: 'missing' },
  ]) {
    const response = await call('POST', url, payload);
    assert.equal(response.statusCode, 400, JSON.stringify(payload));
  }
  const memories = [];
  for (const payload of [
    { scope: 'private', content: 'private-global' },
    { scope: 'private', conversationId: privateChat.id, content: 'private-bound' },
    { scope: 'group', conversationId: group.id, content: 'group-one' },
    { scope: 'group', conversationId: otherGroup.id, content: 'group-two' },
    { scope: 'shared', content: 'shared-all' },
  ]) {
    const response = await call('POST', url, payload);
    assert.equal(response.statusCode, 201, response.body);
    memories.push(response.json());
  }
  const contextual = async (id) => {
    const response = await call('GET', `${url}?conversationId=${id}`);
    assert.equal(response.statusCode, 200);
    return response.json().items.map((m) => m.content).sort();
  };
  assert.deepEqual(await contextual(group.id), ['group-one', 'shared-all']);
  assert.deepEqual(await contextual(privateChat.id), ['private-bound', 'private-global', 'shared-all']);
  assert.equal((await call('GET', `${url}?conversationId=${foreignGroup.id}`)).statusCode, 400);
  assert.equal((await call('GET', `${url}?conversationId=missing`)).statusCode, 400);
  assert.equal((await call('GET', `${url}?scope=bogus`)).statusCode, 400);
  assert.deepEqual((await call('GET', `${url}?scope=shared`)).json().items.map((m) => m.content), ['shared-all']);
  const target = `${url}/${memories[2].id}`;
  assert.equal((await call('PUT', target, { conversationId: foreignGroup.id })).statusCode, 400);
  assert.equal((await call('PUT', target, { scope: 'private' })).statusCode, 400);
  assert.equal((await call('PUT', target, { content: null })).statusCode, 400);
  assert.equal((await call('PUT', target, { pinned: 1 })).statusCode, 400);
  const moved = await call('PUT', target, { scope: 'shared', conversationId: null });
  assert.equal(moved.statusCode, 200);
  assert.equal(moved.json().scope, 'shared');
  assert.equal(moved.json().conversationId, null);
  const sent = await call('POST', `/api/v1/conversations/${privateChat.id}/messages`, { content: 'source text' });
  assert.equal(sent.statusCode, 200);
  const history = (await call('GET', `/api/v1/conversations/${privateChat.id}/messages`)).json();
  const sourceMessageId = history.items[0].id;
  assert.equal((await call('POST', url, { scope: 'private', content: 'sourced', sourceMessageId })).statusCode, 201);
  assert.equal((await call('POST', url, { scope: 'group', conversationId: group.id, content: 'wrong source', sourceMessageId })).statusCode, 400);
  const foreignUrl = url.replace(character.id, (await call('GET', '/api/v1/characters')).json().items.find((c) => c.name === 'Cedar').id);
  assert.equal((await call('POST', foreignUrl, { scope: 'private', content: 'foreign source', sourceMessageId })).statusCode, 400);
});

test('actual outgoing chat requests isolate private, matching group, shared and character memories', async (t) => {
  const { call, requests, url, character, other, privateChat, group, otherGroup } = await fixture(t);
  const add = async (base, payload) => {
    const result = await call('POST', base, payload);
    assert.equal(result.statusCode, 201, result.body);
    return result.json();
  };
  await add(url, { scope: 'private', content: 'PRIVATE_SENTINEL' });
  await add(url, { scope: 'private', conversationId: privateChat.id, content: 'BOUND_PRIVATE_SENTINEL' });
  await add(url, { scope: 'group', conversationId: group.id, content: 'GROUP_SENTINEL' });
  await add(url, { scope: 'group', conversationId: otherGroup.id, content: 'OTHER_GROUP_SENTINEL' });
  await add(url, { scope: 'shared', content: 'SHARED_SENTINEL' });
  const deleted = await add(url, { scope: 'shared', content: 'DELETED_SENTINEL' });
  assert.equal((await call('DELETE', `${url}/${deleted.id}`)).statusCode, 200);
  await add(url.replace(character.id, other.id), { scope: 'shared', content: 'OTHER_CHARACTER_SENTINEL' });
  const send = async (conversationId, speakerId) => {
    const result = await call('POST', `/api/v1/conversations/${conversationId}/messages`, { content: 'Hello', speakerId });
    assert.equal(result.statusCode, 200, result.body);
    assert.match(result.body, /"type":"done"/);
    assert.equal(requests.at(-1).url, 'https://api.example.com/v1/chat/completions');
    return requests.at(-1).messages.map((m) => m.content).join('\n');
  };
  const privatePrompt = await send(privateChat.id, character.id);
  assert.match(privatePrompt, /PRIVATE_SENTINEL/);
  assert.match(privatePrompt, /BOUND_PRIVATE_SENTINEL/);
  assert.match(privatePrompt, /SHARED_SENTINEL/);
  assert.doesNotMatch(privatePrompt, /GROUP_SENTINEL|DELETED_SENTINEL|OTHER_CHARACTER_SENTINEL/);
  const groupPrompt = await send(group.id, character.id);
  assert.match(groupPrompt, /GROUP_SENTINEL/);
  assert.match(groupPrompt, /SHARED_SENTINEL/);
  assert.doesNotMatch(groupPrompt, /PRIVATE_SENTINEL|OTHER_GROUP_SENTINEL|DELETED_SENTINEL|OTHER_CHARACTER_SENTINEL/);
  const otherPrompt = await send(group.id, other.id);
  assert.match(otherPrompt, /OTHER_CHARACTER_SENTINEL/);
  assert.doesNotMatch(otherPrompt, /PRIVATE_SENTINEL|GROUP_SENTINEL|SHARED_SENTINEL|DELETED_SENTINEL/);
  assert.equal(requests.length, 3);
});

test('outgoing memory context is capped, prioritizes pinned entries and respects memoryEnabled', async (t) => {
  const { call, requests, url, character, privateChat } = await fixture(t);
  for (const payload of [
    { scope: 'shared', content: 'UNPINNED_START_' + 'u'.repeat(7985) },
    { scope: 'shared', content: 'PINNED_START_' + 'p'.repeat(7987), pinned: true },
  ]) assert.equal((await call('POST', url, payload)).statusCode, 201);
  const send = async () => {
    const result = await call('POST', `/api/v1/conversations/${privateChat.id}/messages`, { content: 'Hi' });
    assert.equal(result.statusCode, 200, result.body);
    assert.match(result.body, /"type":"done"/);
    return requests.at(-1).messages[0].content;
  };
  const prompt = await send();
  const section = prompt.slice(prompt.indexOf('Character memories'));
  assert.ok(section.length <= 6000, `memory context has ${section.length} characters`);
  assert.match(section, /PINNED_START_/);
  assert.doesNotMatch(section, /UNPINNED_START_/);
  assert.equal((await call('PUT', `/api/v1/characters/${character.id}`, { contextLimit: 1024 })).statusCode, 200);
  const smallPrompt = await send();
  const smallSection = smallPrompt.slice(smallPrompt.indexOf('Character memories'));
  assert.ok(smallSection.length <= Math.floor(1024 * 0.4));
  assert.match(smallSection, /PINNED_START_/);
  assert.equal((await call('PUT', `/api/v1/characters/${character.id}`, { memoryEnabled: false })).statusCode, 200);
  assert.doesNotMatch(await send(), /Character memories|PINNED_START_|UNPINNED_START_/);
});
