import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { createApp } from '../src/app.mjs';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
async function ready(t) {
  const dir = mkdtempSync(join(tmpdir(), 'character-photos-'));
  const options = { dbPath: join(dir, 'db.sqlite'), masterKey: Buffer.alloc(32, 7), setupToken: 'photo-test-setup-token', fetchImpl: async () => { throw Error('No provider calls permitted'); } };
  let app = await createApp(options);
  const setup = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: options.setupToken, username: 'owner', password: 'long-test-password' } });
  const headers = { authorization: `Bearer ${setup.json().accessToken}` };
  const call = (method, path, payload, extra = {}) => app.inject({ method, url: `/api/v1${path}`, headers: { ...headers, ...extra }, ...(payload === undefined ? {} : { payload }) });
  const db = new Database(options.dbPath);
  t.after(async () => { db.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); });
  return { call, db, get app() { return app; }, restart: async () => { await app.close(); app = await createApp(options); } };
}
test('chat image publication persists actual group speaker once and rejects invalid assets', async (t) => {
  const fixture = await ready(t); const { call, db } = fixture;
  const fairy = (await call('POST', '/characters', { name: 'Fairy' })).json().id;
  const elf = (await call('POST', '/characters', { name: 'Elf' })).json().id;
  const { id: profile } = (await call('POST', '/llm-api-profiles', { name: 'Test', baseUrl: 'https://example.com/v1', apiKey: 'fake-key', defaultModel: 'test' })).json();
  await call('PUT', `/characters/${fairy}`, { llmProfileId: profile });
  await call('PUT', `/characters/${elf}`, { llmProfileId: profile });
  const group = (await call('POST', '/conversations', { type: 'group', characterIds: [fairy, elf] })).json().id;
  const privateChat = (await call('POST', '/conversations', { type: 'private', characterIds: [fairy] })).json().id;
  const owner = db.prepare('SELECT id FROM users').get().id;
  const task = randomUUID(), asset = randomUUID();
  db.prepare(`INSERT INTO media_tasks(id,owner_id,kind,character_id,client_key,request_hash,payload_json,encrypted_config,status,next_at,deadline,asset_id,created_at,updated_at) VALUES(?,?,'image',?,?,'hash','{"prompt":"Elf photo"}','unused','succeeded',0,0,?,'2026-01-01','2026-01-01')`).run(task, owner, elf, task, asset);
  db.prepare('INSERT INTO media_assets VALUES(?,?,?,?,?,?)').run(asset, owner, task, 'image/png', png.length, '2026-01-01');
  for (const taskId of [undefined, {}, [], 3, 'not-a-task']) {
    assert.equal((await call('POST', `/conversations/${group}/images`, { taskId })).statusCode, 400);
  }
  const publish = () => call('POST', `/conversations/${group}/images`, { taskId: task });
  const first = await publish();
  assert.equal(first.statusCode, 201);
  assert.equal(first.json().characterId, elf);
  assert.equal((await publish()).json().id, first.json().id);
  assert.equal((await call('POST', `/conversations/${privateChat}/images`, { taskId: task })).statusCode, 409);
  await fixture.restart();
  const messages = (await call('GET', `/conversations/${group}/messages`)).json().items;
  assert.equal(messages.length, 1);
  assert.equal(messages[0].characterId, elf);
  assert.equal(messages[0].mediaUrl, `/api/v1/media/${asset}`);
  assert.equal((await call('GET', `/characters/${elf}/album`)).json().items.length, 1);
  assert.equal((await call('GET', `/characters/${fairy}/album`)).json().items.length, 0);
  db.prepare("UPDATE media_tasks SET kind='tts'").run();
  assert.equal((await publish()).statusCode, 400);
  db.prepare("UPDATE media_tasks SET kind='image',status='failed'").run();
  assert.equal((await publish()).statusCode, 400);
});
test('album backfills existing character image tasks, deduplicates and paginates privately newest first', async (t) => {
  const fixture = await ready(t); const { call, db } = fixture;
  const fairy = (await call('POST', '/characters', { name: 'Fairy' })).json().id;
  const elf = (await call('POST', '/characters', { name: 'Elf' })).json().id;
  const owner = db.prepare('SELECT id FROM users').get().id;
  const add = (character, kind, status, date, asset = randomUUID(), who = owner) => {
    const task = randomUUID();
    db.prepare(`INSERT INTO media_tasks(id,owner_id,kind,character_id,client_key,request_hash,payload_json,encrypted_config,status,next_at,deadline,asset_id,created_at,updated_at) VALUES(?,?,?,?,?,'hash','{}','unused',?,0,0,?,?,?)`).run(task, who, kind, character, task, status, asset, date, date);
    db.prepare('INSERT OR IGNORE INTO media_assets VALUES(?,?,?,?,?,?)').run(asset, who, task, kind === 'tts' ? 'audio/wav' : 'image/png', png.length, date);
    return asset;
  };
  const old = add(fairy, 'image', 'succeeded', '2026-01-01');
  const recent = add(fairy, 'image', 'succeeded', '2026-02-01');
  add(fairy, 'image', 'succeeded', '2026-02-01', recent);
  add(elf, 'image', 'succeeded', '2026-03-01');
  add(fairy, 'tts', 'succeeded', '2026-03-01');
  add(fairy, 'image', 'failed', '2026-03-01');
  add(null, 'image', 'succeeded', '2026-03-01');
  db.prepare('INSERT INTO users VALUES(?,?,?,?)').run('other', 'other', 'unused', '2026-01-01');
  add(fairy, 'image', 'succeeded', '2026-04-01', randomUUID(), 'other');
  assert.equal((await fixture.app.inject({ url: `/api/v1/characters/${fairy}/album` })).statusCode, 401);
  const first = await call('GET', `/characters/${fairy}/album?limit=1`);
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.json().items.map(i => i.assetId), [recent]);
  assert.equal(first.json().items[0].characterId, fairy);
  assert.ok(first.json().nextCursor);
  const second = await call('GET', `/characters/${fairy}/album?limit=1&cursor=${encodeURIComponent(first.json().nextCursor)}`);
  assert.deepEqual(second.json().items.map(i => i.assetId), [old]);
  assert.equal(second.json().nextCursor, null);
  await fixture.restart();
  assert.equal((await call('GET', `/characters/${fairy}/album`)).json().items.length, 2);
  assert.equal((await call('GET', '/characters/missing/album')).statusCode, 404);
  assert.equal((await call('GET', `/characters/${fairy}/album?cursor=garbage`)).statusCode, 400);
});
test('avatar accepts bounded realistic image sizes and rejects oversized input', async (t) => {
  const { call } = await ready(t);
  const bytes = Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024 - png.length)]);
  assert.equal((await call('POST', '/character-avatars', { data: bytes.toString('base64') })).statusCode, 201);
  assert.equal((await call('POST', '/character-avatars', { data: Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]).toString('base64') })).statusCode, 400);
});
test('avatar validation rejects invalid bytes and foreign assignments without leaking private files', async (t) => {
  const { call, app, db } = await ready(t);
  for (const data of ['', '<svg/>', Buffer.from('<svg/>').toString('base64')]) {
    assert.equal((await call('POST', '/character-avatars', { data })).statusCode, 400);
  }
  const uploaded = (await call('POST', '/character-avatars', { data: png.toString('base64') })).json();
  const other = 'other-owner'; const token = 'other-test-session';
  db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(other, other, 'unused', new Date().toISOString());
  db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(createHash('sha256').update(token).digest('hex'), other, '2099-01-01', new Date().toISOString());
  assert.equal((await call('GET', uploaded.avatarUrl.replace('/api/v1', ''), undefined, { authorization: `Bearer ${token}` })).statusCode, 404);
  const foreign = await call('POST', '/characters', { name: 'Other', avatarUrl: uploaded.avatarUrl }, { authorization: `Bearer ${token}` });
  assert.equal(foreign.statusCode, 400);
  assert.equal((await call('POST', '/characters', { name: 'Bad', avatarUrl: 'https://other.example/a.png' })).statusCode, 400);
});
test('avatar upload is authenticated, persistent and can be assigned to a character', async (t) => {
  const fixture = await ready(t); const { call } = fixture;
  assert.equal((await fixture.app.inject({ method: 'POST', url: '/api/v1/character-avatars', payload: { data: png.toString('base64') } })).statusCode, 401);
  const uploaded = await call('POST', '/character-avatars', { data: png.toString('base64') });
  assert.equal(uploaded.statusCode, 201);
  const { avatarUrl } = uploaded.json();
  assert.match(avatarUrl, /^\/api\/v1\/character-avatars\/[a-f0-9-]+$/);
  const character = await call('POST', '/characters', { name: 'Fairy', avatarUrl });
  assert.equal(character.statusCode, 201);
  assert.equal(character.json().avatarUrl, avatarUrl);
  await fixture.restart();
  const image = await call('GET', avatarUrl.replace('/api/v1', ''));
  assert.equal(image.statusCode, 200);
  assert.deepEqual(image.rawPayload, png);
  assert.match(image.headers['cache-control'], /private.*no-store/);
  assert.equal((await call('GET', '/characters')).json().items[0].avatarUrl, avatarUrl);
});
