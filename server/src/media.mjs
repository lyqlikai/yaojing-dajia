import { randomUUID, createHash } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { mkdirSync, mkdtempSync, writeFileSync, openSync, readFileSync, fstatSync, closeSync, constants, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { isIP } from 'node:net';
import { encryptSecret, decryptSecret } from './security.mjs';

// Provider contracts: https://latent.moe/openapi.json and
// https://mimo.mi.com/docs/zh-CN/api/audio/tts-post .
// Non-streaming MiMo TTS only; voice cloning is deliberately unsupported.
// This module shares the application's single-process SQLite deployment model.

const now = () => new Date().toISOString();
const defaults = {
  latent: { baseUrl: 'https://latent.moe' },
  mimo: { baseUrl: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.5-tts', voice: 'mimo_default', language: 'Chinese', format: 'wav', description: '' },
};
const bad = (code, statusCode = 400) => Object.assign(new Error(code), { statusCode, mediaCode: code });

const voices = ['mimo_default', '冰糖', '茉莉', '苏打', '白桦', 'Mia', 'Chloe', 'Milo', 'Dean'];
const voiceKeys = ['model', 'voice', 'language', 'description', 'format'];
function objectKeys(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => !allowed.includes(key))) throw bad('invalid_media_settings');
}
function normalizeVoice(input, explicitVoice = false) {
  if (!['mimo-v2.5-tts', 'mimo-v2.5-tts-voicedesign'].includes(input.model) || !['wav', 'mp3', 'pcm', 'pcm16'].includes(input.format)) throw bad('unsupported_voice_settings');
  if (!['Chinese', 'English', 'Japanese', 'Korean', 'auto'].includes(input.language)) throw bad('unsupported_voice_language');
  if (typeof input.description !== 'string' || input.description.length > 4000) throw bad('invalid_voice_description');
  const out = Object.fromEntries(voiceKeys.map((key) => [key, input[key]]));
  if (input.model === 'mimo-v2.5-tts-voicedesign') {
    if (explicitVoice) throw bad('voice_design_does_not_accept_preset_voice');
    if (!input.description.trim()) throw bad('voice_design_requires_description');
    delete out.voice;
  } else if (!voices.includes(input.voice)) throw bad('unsupported_voice');
  return out;
}
export function characterVoice(input = {}) {
  objectKeys(input, voiceKeys);
  return normalizeVoice({ ...defaults.mimo, ...input }, Object.hasOwn(input, 'voice'));
}
// Fail closed on special/reserved ranges. IPv6 is limited to global unicast;
// IPv4-mapped, transition, link-local and unique-local addresses are denied.
function publicAddress(address) {
  const family = isIP(address);
  if (family === 6) {
    const [first, second] = address.split(':').map((part) => parseInt(part || '0', 16));
    return first >= 0x2000 && first < 0x4000 && first !== 0x2002 && first !== 0x3fff &&
      !(first === 0x2001 && (second < 0x200 || second === 0xdb8));
  }
  if (family !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113));
}
async function checkedHost(url, lookupFn) {
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) throw bad('unsafe_media_host');
  let addresses; let timeout;
  try {
    addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await Promise.race([
      lookupFn(host, { all: true, verbatim: true }),
      new Promise((_resolve, reject) => { timeout = setTimeout(() => reject(bad('media_dns_timeout')), 5000); }),
    ]);
  } catch (error) { throw error.mediaCode ? error : bad('unresolvable_media_host'); }
  finally { clearTimeout(timeout); }
  if (!Array.isArray(addresses) || !addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw bad('unsafe_media_host');
  return addresses[0];
}
async function normalizeBase(value, provider, lookupFn) {
  if (typeof value !== 'string' || value.length > 2048) throw bad('invalid_media_base_url');
  let url;
  try { url = new URL(value); } catch { throw bad('invalid_media_base_url'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port || !['/', provider === 'mimo' ? '/v1' : '/', provider === 'mimo' ? '/v1/' : '/'].includes(url.pathname)) throw bad('unsafe_media_base_url');
  await checkedHost(url, lookupFn);
  return url.origin + (provider === 'mimo' ? '/v1' : '');
}

const digest = (value) => createHash('sha256').update(value).digest('hex');
const uuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const liveStatuses = ['queued', 'leased', 'running'];
const terminalStatuses = ['succeeded', 'failed', 'cancelled', 'uncertain', 'timed_out'];
function imageInput(input) {
  objectKeys(input, ['prompt', 'negativePrompt', 'seed', 'resolution', 'steps', 'sampler', 'scheduler', 'characterId']);
  const out = { prompt: input.prompt, resolution: 'portrait', steps: 8, sampler: 'euler', scheduler: 'sgm_uniform' };
  for (const key of ['resolution', 'steps', 'sampler', 'scheduler']) if (Object.hasOwn(input, key)) out[key] = input[key];
  if (typeof out.prompt !== 'string' || !out.prompt.trim() || [...out.prompt].length > 2000) throw bad('invalid_image_prompt');
  if (Object.hasOwn(input, 'negativePrompt')) {
    if (typeof input.negativePrompt !== 'string' || [...input.negativePrompt].length > 2000) throw bad('invalid_negative_prompt');
    out.negativePrompt = input.negativePrompt;
  }
  if (Object.hasOwn(input, 'seed')) {
    if (!Number.isSafeInteger(input.seed) || input.seed < 0) throw bad('invalid_image_seed');
    out.seed = input.seed;
  }
  if (!['square', 'portrait', 'landscape'].includes(out.resolution) || !Number.isInteger(out.steps) || out.steps < 8 || out.steps > 12 || !['euler', 'res_multistep', 'er_sde'].includes(out.sampler) || !['sgm_uniform', 'beta', 'beta57', 'linear_quadratic'].includes(out.scheduler)) throw bad('invalid_image_parameters');
  return out;
}
// Pin the checked DNS answer on the actual TLS connection (not a check-then-
// fetch race). Test transports are explicitly injected and never used live.
export function pinnedFetch(url, options, address, requestImpl = httpsRequest) {
  return new Promise((resolve, reject) => {
    const req = requestImpl(url, {
      method: options.method, headers: options.headers, signal: options.signal,
      agent: false,
      lookup: (_host, opts, callback) => callback(null, opts?.all ? [address] : address.address, ...(opts?.all ? [] : [address.family])),
    }, (res) => {
      try {
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
        const noBody = options.method === 'HEAD' || [204, 205, 304].includes(res.statusCode);
        if (noBody) res.resume();
        resolve(new Response(noBody ? null : Readable.toWeb(res), { status: res.statusCode, headers }));
      } catch (error) { res.destroy(); reject(error); }
    });
    req.on('error', reject);
    req.end(options.body);
  });
}
async function boundedBody(response, max) {
  if (Number(response.headers.get('content-length')) > max) { await response.body?.cancel(); throw bad('provider_response_too_large', 502); }
  const reader = response.body?.getReader();
  if (!reader) throw bad('empty_provider_response', 502);
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max) throw bad('provider_response_too_large', 502);
      chunks.push(Buffer.from(value));
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  return Buffer.concat(chunks);
}
function imageMime(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())) return 'image/gif';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  throw bad('invalid_image_bytes', 502);
}

export function registerMediaRoutes(app, { db, dbPath, masterKey, lookupFn, fetchImpl }) {
  db.exec(`CREATE TABLE IF NOT EXISTS media_configs (
    owner_id TEXT NOT NULL REFERENCES users(id), provider TEXT NOT NULL,
    encrypted_settings TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(owner_id,provider)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS media_tasks (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL,
    character_id TEXT REFERENCES characters(id) ON DELETE SET NULL,
    client_key TEXT NOT NULL, request_hash TEXT NOT NULL, payload_json TEXT NOT NULL,
    encrypted_config TEXT NOT NULL, status TEXT NOT NULL, remote_id TEXT,
    asset_id TEXT, error TEXT, poll_count INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL, deadline INTEGER NOT NULL, lease_until INTEGER NOT NULL DEFAULT 0,
    cache_key TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(owner_id,client_key)
  );
  CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id),
    task_id TEXT NOT NULL REFERENCES media_tasks(id), mime TEXT NOT NULL,
    byte_length INTEGER NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS media_tasks_due ON media_tasks(status,next_at);
  CREATE TABLE IF NOT EXISTS media_character_voices (
    owner_id TEXT NOT NULL REFERENCES users(id), character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    settings_json TEXT NOT NULL, PRIMARY KEY(owner_id,character_id)
  );`);
  const ephemeral = dbPath === ':memory:';
  const mediaDir = ephemeral ? mkdtempSync(join(tmpdir(), 'yaojing-media-')) : join(dirname(dbPath), 'media');
  mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
  db.exec(`CREATE TABLE IF NOT EXISTS character_avatars (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id),
    mime TEXT NOT NULL, byte_length INTEGER NOT NULL, created_at TEXT NOT NULL
  )`);
  app.post('/api/v1/character-avatars', { bodyLimit: 7 * 1024 * 1024 }, async (request, reply) => {
    objectKeys(request.body, ['data']);
    const data = request.body.data;
    // Avoid a repeated-group regex here: multi-megabyte base64 can exhaust
    // the regexp stack even while remaining inside the request size limit.
    if (typeof data !== 'string' || !data.length || data.length > 6990508 || /[^A-Za-z0-9+/=]/.test(data)) throw bad('invalid_avatar', 400);
    const bytes = Buffer.from(data, 'base64');
    if (bytes.toString('base64') !== data) throw bad('invalid_avatar', 400);
    if (bytes.length > 5 * 1024 * 1024) throw bad('avatar_too_large', 413);
    let mime;
    try { mime = imageMime(bytes); } catch { throw bad('invalid_avatar', 400); }
    const id = randomUUID();
    writeFileSync(join(mediaDir, id), bytes, { flag: 'wx', mode: 0o600 });
    try {
      db.prepare('INSERT INTO character_avatars(id,owner_id,mime,byte_length,created_at) VALUES(?,?,?,?,?)').run(id, request.user.user_id, mime, bytes.length, now());
    } catch (error) { rmSync(join(mediaDir, id), { force: true }); throw error; }
    return reply.code(201).send({ avatarUrl: `/api/v1/character-avatars/${id}` });
  });
  app.get('/api/v1/character-avatars/:id', async (request, reply) => {
    const row = db.prepare('SELECT * FROM character_avatars WHERE id=? AND owner_id=?').get(request.params.id, request.user.user_id);
    if (!row || !uuid(row.id)) throw bad('avatar_not_found', 404);
    let fd;
    try {
      fd = openSync(join(mediaDir, row.id), constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size !== row.byte_length || stat.size > 5 * 1024 * 1024) throw bad('avatar_not_found', 404);
      return reply.header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(row.mime).send(readFileSync(fd));
    } catch { throw bad('avatar_not_found', 404); }
    finally { if (fd !== undefined) closeSync(fd); }
  });
  const readConfig = (owner, provider) => {
    const row = db.prepare('SELECT * FROM media_configs WHERE owner_id=? AND provider=?').get(owner, provider);
    return row ? JSON.parse(decryptSecret(row.encrypted_settings, masterKey)) : null;
  };
  const publicConfig = (provider, config) => ({ provider, ...Object.fromEntries(Object.entries(config ?? defaults[provider]).filter(([key]) => key !== 'apiKey')), hasApiKey: !!(config?.apiKey) });
  // One atomic, restart-safe snapshot of the *previous effective* voice. The
  // marker prevents newly created characters from inheriting retired globals.
  db.exec('CREATE TABLE IF NOT EXISTS media_migrations (name TEXT PRIMARY KEY)');
  db.transaction(() => {
    if (db.prepare('SELECT 1 FROM media_migrations WHERE name=?').get('character-voice-v1')) return;
    const save = db.prepare(`INSERT INTO media_character_voices(owner_id,character_id,settings_json) VALUES(?,?,?)
      ON CONFLICT(owner_id,character_id) DO UPDATE SET settings_json=excluded.settings_json`);
    for (const { id: owner } of db.prepare('SELECT id FROM users').all()) {
      const legacy = readConfig(owner, 'mimo') ?? {};
      for (const { id } of db.prepare('SELECT id FROM characters').all()) {
        const row = db.prepare('SELECT settings_json FROM media_character_voices WHERE owner_id=? AND character_id=?').get(owner, id);
        const override = row ? JSON.parse(row.settings_json) : {};
        const effective = normalizeVoice({ ...defaults.mimo, ...legacy, ...override }, Object.hasOwn(override, 'voice'));
        save.run(owner, id, JSON.stringify(effective));
      }
    }
    db.prepare('INSERT INTO media_migrations(name) VALUES(?)').run('character-voice-v1');
  })();
  app.get('/api/v1/media-configs', async (request) => ({ items: Object.keys(defaults).map((provider) => publicConfig(provider, readConfig(request.user.user_id, provider))) }));
  app.put('/api/v1/media-configs/:provider', async (request) => {
    const { provider } = request.params;
    if (!Object.hasOwn(defaults, provider)) throw bad('unknown_media_provider');
    const old = readConfig(request.user.user_id, provider);
    const input = request.body;
    objectKeys(input, ['baseUrl', 'apiKey', ...(provider === 'mimo' ? voiceKeys : [])]);
    const config = { ...defaults[provider], ...old, ...input };
    config.baseUrl = await normalizeBase(config.baseUrl, provider, lookupFn);
    if (provider === 'mimo') {
      normalizeVoice(config, Object.hasOwn(input, 'voice'));
      for (const key of voiceKeys) delete config[key];
      // Accept valid legacy client payloads but freeze their obsolete defaults.
      // Neither new characters nor dispatch ever reads these compatibility fields.
      Object.assign(config, Object.fromEntries(voiceKeys.filter(key => Object.hasOwn(old ?? defaults.mimo, key)).map(key => [key, (old ?? defaults.mimo)[key]])));
    }
    if (typeof config.apiKey !== 'string' || !config.apiKey || config.apiKey.length > 8192) throw bad('invalid_api_key');
    db.prepare(`INSERT INTO media_configs(owner_id,provider,encrypted_settings,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(owner_id,provider) DO UPDATE SET encrypted_settings=excluded.encrypted_settings,updated_at=excluded.updated_at`)
      .run(request.user.user_id, provider, encryptSecret(JSON.stringify(config), masterKey), now());
    return publicConfig(provider, config);
  });

  db.exec(`CREATE TABLE IF NOT EXISTS media_messages (
    task_id TEXT PRIMARY KEY REFERENCES media_tasks(id),
    message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES users(id), asset_id TEXT NOT NULL REFERENCES media_assets(id)
  )`);
  app.post('/api/v1/conversations/:id/images', async (request, reply) => {
    objectKeys(request.body, ['taskId']);
    if (!uuid(request.body.taskId)) throw bad('invalid_image_task');
    if (!db.prepare('SELECT id FROM conversations WHERE id=?').get(request.params.id)) throw bad('conversation_not_found', 404);
    const task = db.prepare(`SELECT t.*,a.mime FROM media_tasks t JOIN media_assets a ON a.id=t.asset_id AND a.owner_id=t.owner_id
      WHERE t.id=? AND t.owner_id=?`).get(request.body.taskId, request.user.user_id);
    if (!task || task.kind !== 'image' || task.status !== 'succeeded' || !task.mime.startsWith('image/') || !task.character_id) throw bad('invalid_image_task');
    const existing = db.prepare('SELECT m.* FROM media_messages mm JOIN messages m ON m.id=mm.message_id WHERE mm.task_id=?').get(task.id);
    if (existing && existing.conversation_id !== request.params.id) throw bad('image_already_published', 409);
    if (!db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND character_id=?').get(request.params.id, task.character_id)) throw bad('character_not_in_conversation', 409);
    if (existing) return { id: existing.id, characterId: existing.character_id };
    const id = randomUUID(); const timestamp = now();
    db.transaction(() => {
      const seq = db.prepare('SELECT COALESCE(MAX(sequence),0)+1 AS n FROM messages WHERE conversation_id=?').get(request.params.id).n;
      db.prepare('INSERT INTO messages(id,conversation_id,sequence,role,character_id,content,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(id, request.params.id, seq, 'assistant', task.character_id, JSON.parse(task.payload_json).prompt ?? '', timestamp);
      db.prepare('INSERT INTO media_messages VALUES(?,?,?,?)').run(task.id, id, request.user.user_id, task.asset_id);
      db.prepare('UPDATE conversations SET updated_at=? WHERE id=?').run(timestamp, request.params.id);
    })();
    return reply.code(201).send({ id, characterId: task.character_id });
  });
  const findTask = (owner, id) => db.prepare('SELECT * FROM media_tasks WHERE owner_id=? AND id=?').get(owner, id);
  const serializeTask = (row) => ({ id: row.id, kind: row.kind, characterId: row.character_id, status: row.status, error: row.error, pollCount: row.poll_count, assetId: row.asset_id, mediaUrl: row.asset_id ? `/api/v1/media/${row.asset_id}` : null, createdAt: row.created_at, updatedAt: row.updated_at });
  app.get('/api/v1/media-tasks/:id', async (request) => {
    const row = findTask(request.user.user_id, request.params.id);
    if (!row) throw bad('media_task_not_found', 404);
    return serializeTask(row);
  });
  const characterExists = (id) => typeof id === 'string' && Boolean(db.prepare('SELECT id FROM characters WHERE id=?').get(id));
  // Read through durable tasks, including images created before albums existed.
  // Untagged legacy tasks cannot safely be attributed to an arbitrary character.
  db.exec(`CREATE INDEX IF NOT EXISTS media_tasks_character_album ON media_tasks(owner_id,character_id,kind,status,asset_id);
    CREATE INDEX IF NOT EXISTS media_assets_album_order ON media_assets(owner_id,created_at DESC,id DESC);`);
  app.get('/api/v1/characters/:id/album', async (request) => {
    if (!characterExists(request.params.id)) throw bad('unknown_character', 404);
    const limit = Number(request.query.limit ?? 30);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw bad('invalid_album_limit');
    let cursor = null;
    if (request.query.cursor) {
      try {
        cursor = JSON.parse(Buffer.from(request.query.cursor, 'base64url').toString());
        if (!Array.isArray(cursor) || cursor.length !== 2 || typeof cursor[0] !== 'string' || !uuid(cursor[1])) throw Error();
      } catch { throw bad('invalid_album_cursor'); }
    }
    const rows = db.prepare(`SELECT a.id, a.mime, a.created_at FROM media_assets a
      WHERE a.owner_id=? AND a.mime LIKE 'image/%' AND EXISTS (
        SELECT 1 FROM media_tasks t WHERE t.owner_id=a.owner_id AND t.asset_id=a.id
          AND t.character_id=? AND t.kind='image' AND t.status='succeeded'
      ) AND (? IS NULL OR a.created_at<? OR (a.created_at=? AND a.id<?))
      ORDER BY a.created_at DESC,a.id DESC LIMIT ?`).all(request.user.user_id, request.params.id,
        cursor?.[0] ?? null, cursor?.[0] ?? null, cursor?.[0] ?? null, cursor?.[1] ?? null, limit + 1);
    const items = rows.slice(0, limit).map(row => ({ assetId: row.id, characterId: request.params.id, mediaUrl: `/api/v1/media/${row.id}`, mime: row.mime, createdAt: row.created_at }));
    const last = items.at(-1);
    return { items, nextCursor: rows.length > limit ? Buffer.from(JSON.stringify([last.createdAt, last.assetId])).toString('base64url') : null };
  });
  const voiceOverride = (owner, id) => {
    const row = db.prepare('SELECT settings_json FROM media_character_voices WHERE owner_id=? AND character_id=?').get(owner, id);
    const stored = row ? JSON.parse(row.settings_json) : {};
    return normalizeVoice({ ...defaults.mimo, ...stored }, false);
  };
  app.get('/api/v1/characters/:id/voice', async (request) => {
    if (!characterExists(request.params.id)) throw bad('unknown_character', 404);
    return voiceOverride(request.user.user_id, request.params.id);
  });
  app.put('/api/v1/characters/:id/voice', async (request) => {
    if (!characterExists(request.params.id)) throw bad('unknown_character', 404);
    objectKeys(request.body, voiceKeys);
    const config = normalizeVoice({ ...voiceOverride(request.user.user_id, request.params.id), ...request.body }, Object.hasOwn(request.body, 'voice'));
    db.prepare(`INSERT INTO media_character_voices(owner_id,character_id,settings_json) VALUES(?,?,?)
      ON CONFLICT(owner_id,character_id) DO UPDATE SET settings_json=excluded.settings_json`)
      .run(request.user.user_id, request.params.id, JSON.stringify(config));
    return config;
  });
  const cachedAsset = (owner, cacheKey) => {
    if (!cacheKey) return null;
    const rows = db.prepare(`SELECT DISTINCT a.id AS asset_id,a.byte_length FROM media_tasks t
      JOIN media_assets a ON a.id=t.asset_id AND a.owner_id=t.owner_id
      WHERE t.owner_id=? AND t.cache_key=? AND t.status='succeeded' LIMIT 20`).all(owner, cacheKey);
    for (const row of rows) {
      let fd;
      try {
        if (!uuid(row.asset_id)) continue;
        fd = openSync(join(mediaDir, row.asset_id), constants.O_RDONLY | constants.O_NOFOLLOW);
        const stat = fstatSync(fd);
        if (stat.isFile() && stat.size === row.byte_length && stat.size <= 20 * 1024 * 1024) return row;
      } catch {} finally { if (fd !== undefined) closeSync(fd); }
    }
    return null;
  };
  const submitTask = async (kind, request, reply) => {
    let payload;
    if (kind === 'image') payload = imageInput(request.body);
    else {
      objectKeys(request.body, ['text', 'characterId']);
      if (typeof request.body.text !== 'string' || !request.body.text.trim() || request.body.text.length > 8000) throw bad('invalid_tts_text');
      payload = { text: request.body.text };
    }
    const owner = request.user.user_id;
    const characterId = request.body.characterId ?? null;
    if (characterId !== null && (typeof characterId !== 'string' || !db.prepare('SELECT id FROM characters WHERE id=?').get(characterId))) throw bad('unknown_character');
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || !key.trim() || key.length > 200) throw bad('idempotency_key_required');
    const requestHash = digest(JSON.stringify({ kind, characterId, payload }));
    const existing = db.prepare('SELECT * FROM media_tasks WHERE owner_id=? AND client_key=?').get(owner, key);
    if (existing) {
      if (existing.request_hash !== requestHash) throw bad('idempotency_conflict', 409);
      return reply.code(202).send(serializeTask(existing));
    }
    let config = readConfig(owner, kind === 'image' ? 'latent' : 'mimo');
    if (!config) throw bad('media_provider_not_configured', 409);
    if (kind === 'tts') {
      const override = characterId ? voiceOverride(owner, characterId) : normalizeVoice(defaults.mimo);
      config = {
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        ...override,
      };
    }
    const id = randomUUID(); const timestamp = now(); const at = Date.now();
    const cacheKey = kind === 'tts' ? digest(JSON.stringify({ owner, characterId, payload, config })) : null;
    const cached = cachedAsset(owner, cacheKey);
    db.prepare(`INSERT INTO media_tasks(id,owner_id,kind,character_id,client_key,request_hash,payload_json,encrypted_config,status,next_at,deadline,cache_key,asset_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, owner, kind, characterId, key, requestHash, JSON.stringify(payload), encryptSecret(JSON.stringify(config), masterKey), cached ? 'succeeded' : 'pending', at, at + 600000, cacheKey, cached?.asset_id ?? null, timestamp, timestamp);
    return reply.code(202).send(serializeTask(findTask(owner, id)));
  };
  app.post('/api/v1/media-tasks/images', (request, reply) => submitTask('image', request, reply));
  app.post('/api/v1/media-tasks/tts', (request, reply) => submitTask('tts', request, reply));
  app.post('/api/v1/media-tasks/:id/cancel', async (request, reply) => {
    const job = findTask(request.user.user_id, request.params.id);
    if (!job) throw bad('media_task_not_found', 404);
    if (job.status === 'cancelled') return serializeTask(job);
    if (terminalStatuses.includes(job.status)) throw bad('media_task_not_cancellable', 409);
    const local = job.status === 'pending' && !job.lease_until;
    db.prepare('UPDATE media_tasks SET status=?,next_at=?,updated_at=? WHERE id=?').run(local ? 'cancelled' : 'cancel_pending', Date.now(), now(), job.id);
    if (job.kind === 'tts') jobControllers.get(job.id)?.abort();
    return reply.code(202).send(serializeTask(findTask(job.owner_id, job.id)));
  });
  app.post('/api/v1/media-tasks/:id/retry', async (request, reply) => {
    const job = findTask(request.user.user_id, request.params.id);
    if (!job) throw bad('media_task_not_found', 404);
    // MiMo has no documented idempotency guarantee: never replay its POST.
    if (job.kind !== 'image' || !['uncertain', 'failed'].includes(job.status)) throw bad('media_task_not_retryable', 409);
    if (['provider_http_429', 'provider_http_503'].includes(job.error) && job.next_at > Date.now()) {
      reply.header('retry-after', Math.ceil((job.next_at - Date.now()) / 1000));
      throw bad('provider_retry_cooldown', 429);
    }
    db.prepare('UPDATE media_tasks SET status=?,error=NULL,next_at=?,deadline=?,lease_until=0,poll_count=0,updated_at=? WHERE id=?')
      .run(job.remote_id ? 'running' : 'pending', Date.now(), Date.now() + 600000, now(), job.id);
    return reply.code(202).send(serializeTask(findTask(job.owner_id, job.id)));
  });
  app.get('/api/v1/media/:id', async (request, reply) => {
    const row = db.prepare('SELECT * FROM media_assets WHERE id=? AND owner_id=?').get(request.params.id, request.user.user_id);
    if (!row || !uuid(row.id)) throw bad('media_not_found', 404);
    let fd;
    try {
      fd = openSync(join(mediaDir, row.id), constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size !== row.byte_length || stat.size > 20 * 1024 * 1024) throw bad('media_not_found', 404);
      const bytes = readFileSync(fd);
      return reply.header('cache-control', 'private, no-store').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").type(row.mime).send(bytes);
    } catch { throw bad('media_not_found', 404); }
    finally { if (fd !== undefined) closeSync(fd); }
  });

  const update = (id, status, error = null) => db.prepare('UPDATE media_tasks SET status=?,error=?,updated_at=? WHERE id=?').run(status, error, now(), id);
  const saveAsset = (job, bytes, mime) => {
    if (findTask(job.owner_id, job.id).status === 'cancel_pending') {
      update(job.id, 'cancelled', job.kind === 'tts' ? 'local_cancel_only_provider_may_charge' : null);
      return;
    }
    const id = randomUUID();
    writeFileSync(join(mediaDir, id), bytes, { flag: 'wx', mode: 0o600 });
    try {
      db.transaction(() => {
        db.prepare('INSERT INTO media_assets(id,owner_id,task_id,mime,byte_length,created_at) VALUES(?,?,?,?,?,?)').run(id, job.owner_id, job.id, mime, bytes.length, now());
        db.prepare("UPDATE media_tasks SET status='succeeded',asset_id=?,error=NULL,updated_at=? WHERE id=?").run(id, now(), job.id);
      })();
    } catch (error) { rmSync(join(mediaDir, id), { force: true }); throw error; }
  };
  const controllers = new Set();
  const jobControllers = new Map();
  const outgoing = async (job, config, path, category, { method = 'GET', body, binary = false } = {}) => {
    const url = new URL(config.baseUrl + path);
    const address = await checkedHost(url, lookupFn);
    if (category !== 'image_cancel' && findTask(job.owner_id, job.id).status === 'cancel_pending') throw bad('cancelled_before_dispatch');
    const id = randomUUID();
    db.prepare('INSERT INTO provider_requests(id,character_id,model,category,status,started_at) VALUES(?,?,?,?,?,?)').run(id, job.character_id, config.model ?? 'latent', category, 'running', now());
    const controller = new AbortController(); controllers.add(controller); jobControllers.set(job.id, controller);
    let dispatched = false; let confirmed = false;
    const timeout = setTimeout(() => controller.abort(), category === 'tts' ? 120000 : 30000); timeout.unref();
    try {
      const options = { method, redirect: 'error', signal: controller.signal, headers: { authorization: `Bearer ${config.apiKey}` } };
      if (category === 'tts') options.headers = { 'api-key': config.apiKey };
      if (category === 'image') options.headers['Idempotency-Key'] = job.id;
      if (body !== undefined) { options.body = JSON.stringify(body); options.headers['content-type'] = 'application/json'; }
      dispatched = true;
      const response = fetchImpl === globalThis.fetch ? await pinnedFetch(url, options, address) : await fetchImpl(url.href, options);
      confirmed = true;
      if (!response.ok) {
        await response.body?.cancel();
        const error = bad(`provider_http_${response.status}`, 502);
        const retry = response.headers.get('retry-after');
        const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : Math.ceil((Date.parse(retry) - Date.now()) / 1000);
        error.retryAfterMs = Math.min(3600000, Math.max(2000, Number.isFinite(seconds) ? seconds * 1000 : 2000));
        throw error;
      }
      const bytes = await boundedBody(response, binary ? 20 * 1024 * 1024 : category === 'tts' ? 28 * 1024 * 1024 : 1024 * 1024);
      const payload = binary ? bytes : JSON.parse(bytes.toString('utf8'));
      const tokens = (key) => Number.isSafeInteger(payload?.usage?.[key]) && payload.usage[key] >= 0 ? payload.usage[key] : null;
      db.prepare("UPDATE provider_requests SET status='succeeded',prompt_tokens=?,completion_tokens=?,total_tokens=?,finished_at=? WHERE id=?").run(tokens('prompt_tokens'), tokens('completion_tokens'), tokens('total_tokens'), now(), id);
      return payload;
    } catch (error) {
      db.prepare("UPDATE provider_requests SET status='failed',finished_at=? WHERE id=?").run(now(), id);
      error.dispatched = dispatched; error.confirmed = confirmed;
      throw error;
    } finally { clearTimeout(timeout); controllers.delete(controller); jobControllers.delete(job.id); }
  };
  const acceptRemote = async (job, config, remote) => {
    if (!uuid(remote?.id) || (job.remote_id && remote.id !== job.remote_id) || ![...liveStatuses, 'succeeded', 'failed', 'cancelled'].includes(remote.status)) throw bad('invalid_latent_response', 502);
    if (findTask(job.owner_id, job.id).status === 'cancel_pending') {
      db.prepare('UPDATE media_tasks SET remote_id=?,updated_at=? WHERE id=?').run(remote.id, now(), job.id);
      return;
    }
    db.prepare('UPDATE media_tasks SET remote_id=?,status=?,updated_at=? WHERE id=?').run(remote.id, remote.status === 'succeeded' ? 'downloading' : remote.status, now(), job.id);
    if (remote.status === 'succeeded') {
      if (!uuid(remote.artworkId)) throw bad('invalid_latent_artwork', 502);
      const bytes = await outgoing(job, config, `/api/media/${remote.artworkId}?size=preview`, 'image_download', { binary: true });
      saveAsset(job, bytes, imageMime(bytes));
    } else if (remote.status === 'failed') update(job.id, 'failed', 'latent_generation_failed');
  };
  let active = null; let closing = false;
  const run = async (at) => {
    const jobs = db.prepare("SELECT * FROM media_tasks WHERE status NOT IN ('succeeded','failed','cancelled','uncertain','timed_out') AND next_at<=? ORDER BY created_at LIMIT 8").all(at);
    for (let job of jobs) {
      if (closing) return;
      if (!db.prepare('UPDATE media_tasks SET lease_until=? WHERE id=? AND lease_until<=?').run(at + 180000, job.id, at).changes) continue;
      job = findTask(job.owner_id, job.id);
      let phase = 'prepare'; let retryAfterMs = 2000;
      try {
        const config = JSON.parse(decryptSecret(job.encrypted_config, masterKey));
        if (job.status === 'submitting') { update(job.id, 'uncertain', 'interrupted_submission'); continue; }
        const timedOut = job.deadline <= at || job.poll_count >= 150;
        if (job.status === 'cancel_pending' || timedOut) {
          if (job.kind === 'image' && job.remote_id) {
            phase = 'cancel';
            const result = await outgoing(job, config, `/api/generate/${job.remote_id}/cancel`, 'image_cancel', { method: 'POST' });
            if (result.ok !== true) throw bad('invalid_cancel_response', 502);
          }
          update(job.id, timedOut ? 'timed_out' : 'cancelled', job.kind === 'tts' ? 'local_cancel_only_provider_may_charge' : timedOut ? 'polling_limit_reached' : null);
          continue;
        }
        if (job.kind === 'tts') {
          const cached = cachedAsset(job.owner_id, job.cache_key);
          if (cached) {
            db.prepare("UPDATE media_tasks SET status='succeeded',asset_id=?,updated_at=? WHERE id=?").run(cached.asset_id, now(), job.id);
            continue;
          }
          phase = 'submit';
          update(job.id, 'submitting');
          const messages = [];
          const instructions = [
            config.language !== 'auto' ? `Speak in ${config.language}.` : '',
            config.description,
          ].filter(Boolean).join(' ');
          if (instructions) messages.push({ role: 'user', content: instructions });
          messages.push({ role: 'assistant', content: JSON.parse(job.payload_json).text });
          const audio = { format: config.format };
          if (config.model === 'mimo-v2.5-tts') audio.voice = config.voice;
          const response = await outgoing(job, config, '/chat/completions', 'tts', { method: 'POST', body: { model: config.model, stream: false, messages, audio } });
          const data = response.choices?.[0]?.message?.audio?.data;
          if (response.choices?.[0]?.finish_reason !== 'stop' || typeof data !== 'string' || !data || data.length > 28 * 1024 * 1024 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)) throw bad('invalid_mimo_audio', 502);
          const bytes = Buffer.from(data, 'base64');
          if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw bad('invalid_mimo_audio', 502);
          const mime = config.format === 'wav' ? 'audio/wav' : config.format === 'mp3' ? 'audio/mpeg' : 'audio/pcm';
          if (config.format === 'wav' && (bytes.subarray(0, 4).toString() !== 'RIFF' || bytes.subarray(8, 12).toString() !== 'WAVE')) throw bad('invalid_mimo_audio', 502);
          if (config.format === 'mp3' && bytes.subarray(0, 3).toString() !== 'ID3' && !(bytes[0] === 255 && (bytes[1] & 224) === 224)) throw bad('invalid_mimo_audio', 502);
          if (['pcm', 'pcm16'].includes(config.format) && bytes.length % 2 !== 0) throw bad('invalid_mimo_audio', 502);
          saveAsset(job, bytes, mime);
        } else if (job.status === 'pending') {
          const capacity = await outgoing(job, config, '/api/generate/status', 'image_capacity');
          if (!Number.isInteger(capacity.workersOnline) || capacity.workersOnline < 1) throw bad('latent_no_workers', 502);
          if (!db.prepare("UPDATE media_tasks SET status='submitting',updated_at=? WHERE id=? AND status='pending'").run(now(), job.id).changes) continue;
          phase = 'submit';
          const remote = await outgoing(job, config, '/api/generate', 'image', { method: 'POST', body: JSON.parse(job.payload_json) });
          await acceptRemote(job, config, remote);
        } else {
          db.prepare('UPDATE media_tasks SET poll_count=poll_count+1 WHERE id=?').run(job.id);
          const remote = await outgoing(job, config, `/api/generate/${job.remote_id}`, 'image_poll');
          await acceptRemote(job, config, remote);
        }
      } catch (error) {
        retryAfterMs = error.retryAfterMs ?? 2000;
        const current = findTask(job.owner_id, job.id);
        if (current.status === 'cancel_pending' && error.mediaCode === 'cancelled_before_dispatch') {
          if (!current.remote_id) update(job.id, 'cancelled');
        } else if (current.status === 'cancel_pending' && job.kind === 'tts') update(job.id, 'cancelled', 'local_cancel_only_provider_may_charge');
        else {
          const uncertain = phase === 'submit' && !current.remote_id && (!error.mediaCode || error.dispatched && !error.confirmed || error.mediaCode.startsWith('invalid_latent'));
          update(job.id, uncertain ? 'uncertain' : 'failed', error.mediaCode ?? (uncertain ? 'submission_outcome_unknown' : 'media_provider_failed'));
        }
      } finally {
        db.prepare('UPDATE media_tasks SET next_at=?,lease_until=0 WHERE id=?').run(at + retryAfterMs, job.id);
      }
    }
  };
  const runOnce = ({ at = Date.now() } = {}) => {
    if (closing) return Promise.resolve();
    if (active) return active;
    active = run(at).finally(() => { active = null; });
    return active;
  };
  app.decorate('media', { runOnce });
  const timer = setInterval(() => runOnce().catch(() => {}), 2000); timer.unref();
  app.addHook('preClose', async () => {
    closing = true; clearInterval(timer);
    for (const controller of controllers) controller.abort();
    await active;
    if (ephemeral) rmSync(mediaDir, { recursive: true, force: true });
  });
}

