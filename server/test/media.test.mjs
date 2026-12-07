import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createApp } from '../src/app.mjs';
import { encryptSecret } from '../src/security.mjs';

const masterKey = Buffer.alloc(32, 9);
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const remoteId = '78da8910-ade3-4079-9bf3-c4161fa9a8e6';
const artworkId = '96153168-4f13-4528-bee4-686c314d78fd';
const generation = (status, extra = {}) => ({ id: remoteId, status, prompt: 'a fairy', seed: 1, width: 920, height: 1536, steps: 8, createdAt: new Date().toISOString(), ...extra });
async function ready(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'yaojing-media-test-'));
  const app = await createApp({ dbPath: join(dir, 'test.sqlite'), masterKey, setupToken: 'media-test-setup-token', lookupFn: publicLookup, ...options });
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  const res = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: 'media-test-setup-token', username: 'owner', password: 'a-long-media-password' } });
  const headers = { authorization: ['Bearer', res.json()['access' + 'Token']].join(' ') };
  const call = (method, url, payload, extra = {}) => app.inject({ method, url: `/api/v1${url}`, headers: { ...headers, ...extra }, ...(payload === undefined ? {} : { payload }) });
  return { app, call, dir, headers };
}

test('character voices materialize all settings and partial edits never inherit global personality', async (t) => {
  const calls = [];
  const { app, call } = await ready(t, { fetchImpl: async (url, options) => {
    calls.push(JSON.parse(options.body));
    return json({ choices: [{ finish_reason: 'stop', message: { audio: { data: Buffer.from('RIFF0000WAVEfmt fake audio').toString('base64') } } }] });
  } });
  await call('PUT', '/media-configs/mimo', { apiKey: 'shared', language: 'English', voice: 'Mia', description: 'legacy global' });
  const a = (await call('POST', '/characters', { name: 'A' })).json();
  assert.deepEqual((await call('GET', `/characters/${a.id}/voice`)).json(), { model: 'mimo-v2.5-tts', voice: 'mimo_default', language: 'Chinese', format: 'wav', description: '' });
  await call('PUT', `/characters/${a.id}/voice`, { voice: 'Chloe', description: 'only A' });
  await call('PUT', `/characters/${a.id}/voice`, { language: 'Japanese' });
  const v = (await call('GET', `/characters/${a.id}/voice`)).json();
  assert.equal(v.voice, 'Chloe'); assert.equal(v.description, 'only A');
  await call('PUT', '/media-configs/mimo', { language: 'Korean', voice: 'Dean' });
  const task = await call('POST', '/media-tasks/tts', { text: 'A speaking', characterId: a.id }, { 'idempotency-key': 'isolated-a' });
  await app.media.runOnce();
  assert.equal((await call('GET', `/media-tasks/${task.json().id}`)).json().status, 'succeeded');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { model: v.model, stream: false, messages: [{ role: 'user', content: 'Speak in Japanese. only A' }, { role: 'assistant', content: 'A speaking' }], audio: { format: v.format, voice: 'Chloe' } });
});

test('character creation atomically saves its independent voice and rejects invalid voice without creating a character', async (t) => {
  const { call } = await ready(t);
  const voice = {model:'mimo-v2.5-tts-voicedesign', language:'English', format:'mp3', description:'warm designed voice'};
  const created = await call('POST', '/characters', {name:'Designed', voice});
  assert.equal(created.statusCode, 201);
  assert.deepEqual((await call('GET', `/characters/${created.json().id}/voice`)).json(), voice);
  assert.equal((await call('POST', '/characters', {name:'Invalid', voice:{model:'invented'}})).statusCode, 400);
  assert.equal((await call('GET', '/characters')).json().items.length, 1);
});

test('legacy disk migration snapshots missing and partial voices once, resumes queued snapshots and survives restart', async (t) => {
  const { app, call, dir, headers } = await ready(t);
  const a = (await call('POST', '/characters', { name: 'Legacy A' })).json();
  const b = (await call('POST', '/characters', { name: 'Legacy B' })).json();
  const c = (await call('POST', '/characters', { name: 'Legacy C' })).json();
  await app.close();
  const db = new Database(join(dir, 'test.sqlite'));
  const owner = db.prepare('SELECT id FROM users').get().id;
  const legacy = {baseUrl:'https://api.xiaomimimo.com/v1', apiKey:'old-shared-key', model:'mimo-v2.5-tts', voice:'Mia', language:'English', format:'mp3', description:'Old global'};
  db.prepare('INSERT INTO media_configs VALUES(?,?,?,?)').run(owner, 'mimo', encryptSecret(JSON.stringify(legacy), masterKey), new Date().toISOString());
  db.prepare('DELETE FROM media_migrations').run();
  db.prepare('DELETE FROM media_character_voices WHERE character_id=?').run(a.id);
  db.prepare('UPDATE media_character_voices SET settings_json=? WHERE character_id=?').run(JSON.stringify({voice:'Chloe', description:'B only'}), b.id);
  db.prepare('UPDATE media_character_voices SET settings_json=? WHERE character_id=?').run(JSON.stringify({model:'mimo-v2.5-tts-voicedesign', language:'Japanese', format:'pcm16', description:'C design'}), c.id);
  db.close();
  const calls = [];
  let current = await createApp({ setupToken:'media-test-setup-token', dbPath: join(dir, 'test.sqlite'), masterKey, lookupFn: publicLookup, fetchImpl: async (_url, options) => {
    calls.push({body:JSON.parse(options.body), key: options.headers['api-key']});
    const format = calls.at(-1).body.audio.format;
    const bytes = format === 'mp3' ? Buffer.from('ID3fixture') : Buffer.from([0,1,2,3]);
    return json({choices:[{finish_reason:'stop',message:{audio:{data:bytes.toString('base64')}}}]});
  } });
  t.after(() => current.close());
  const invoke = (method, url, payload, extra={}) => current.inject({method,url:'/api/v1'+url,headers:{...headers,...extra},...(payload===undefined?{}:{payload})});
  const expected = [
    {model:legacy.model, voice:'Mia', language:'English', format:'mp3', description:'Old global'},
    {model:legacy.model, voice:'Chloe', language:'English', format:'mp3', description:'B only'},
    {model:'mimo-v2.5-tts-voicedesign', language:'Japanese', format:'pcm16', description:'C design'},
  ];
  for (const [i, character] of [a,b,c].entries()) assert.deepEqual((await invoke('GET', `/characters/${character.id}/voice`)).json(), expected[i]);
  const queued = [];
  for (const [i, character] of [a,b,c].entries()) {
    const response = await invoke('POST', '/media-tasks/tts', {characterId:character.id,text:'Legacy '+i}, {'idempotency-key':'legacy-'+i});
    assert.equal(response.statusCode,202); queued.push(response.json().id);
  }
  await invoke('PUT', '/media-configs/mimo', {apiKey:'changed-key', voice:'Dean', language:'Korean', format:'wav', description:'must not leak'});
  await invoke('PUT', `/characters/${a.id}/voice`, {voice:'Dean'});
  await current.close();
  current = await createApp({setupToken:'media-test-setup-token',dbPath:join(dir,'test.sqlite'),masterKey,lookupFn:publicLookup,fetchImpl: async (_url,options) => {
    const body=JSON.parse(options.body); calls.push({body,key:options.headers['api-key']});
    return json({choices:[{finish_reason:'stop',message:{audio:{data:(body.audio.format==='mp3'?Buffer.from('ID3fixture'):Buffer.from([0,1,2,3])).toString('base64')}}}]});
  }});
  await current.media.runOnce();
  assert.equal(calls.length,3);
  for (const [i,id] of queued.entries()) {
    assert.equal((await invoke('GET', `/media-tasks/${id}`)).json().status,'succeeded');
    assert.equal(calls[i].key,'old-shared-key'); // queued tasks retain encrypted dispatch snapshot
    assert.deepEqual(calls[i].body, {model:expected[i].model,stream:false,messages:[{role:'user',content:`Speak in ${expected[i].language}. ${expected[i].description}`},{role:'assistant',content:'Legacy '+i}],audio:{format:expected[i].format,...(expected[i].voice?{voice:expected[i].voice}:{})}});
  }
  assert.equal((await invoke('GET', `/characters/${a.id}/voice`)).json().voice,'Dean');
  assert.deepEqual((await invoke('GET', `/characters/${b.id}/voice`)).json(),expected[1]);
  const fresh=(await invoke('POST','/characters',{name:'Fresh after restart'})).json();
  assert.equal((await invoke('GET',`/characters/${fresh.id}/voice`)).json().voice,'mimo_default');
});

test('private/group legacy/durable replies read aloud with their actual speaker complete independent voice', async t => {
  const ttsCalls=[];
  let replySequence=0;
  const {app,call}=await ready(t,{fetchImpl:async (_url,options)=>{
    const body=JSON.parse(options.body);
    if (!body.audio) return new Response(`data: ${JSON.stringify({choices:[{delta:{content:'reply '+(++replySequence)},finish_reason:'stop'}]})}\n\ndata: [DONE]\n\n`,{headers:{'content-type':'text/event-stream'}});
    ttsCalls.push(body);
    return json({choices:[{finish_reason:'stop',message:{audio:{data:Buffer.from('ID3fixture').toString('base64')}}}]});
  }});
  const profile=(await call('POST','/llm-api-profiles',{name:'Chat',baseUrl:'https://chat.example/v1',apiKey:'chat-fixture-key',defaultModel:'chat-model'})).json();
  await call('PUT','/media-configs/mimo',{baseUrl:'https://api.xiaomimimo.com/v1',apiKey:'shared-fixture-key',voice:'Dean',description:'must not inherit'});
  const voices=[{model:'mimo-v2.5-tts',voice:'Chloe',language:'English',format:'mp3',description:'Only Chloe'}, {model:'mimo-v2.5-tts-voicedesign',language:'Japanese',format:'pcm16',description:'Only designed speaker'}];
  const characters=[];
  for(const [i,voice] of voices.entries()) characters.push((await call('POST','/characters',{name:'Speaker '+i,llmProfileId:profile.id,voice})).json());
  let sequence=0;
  for(const type of ['private','group']) {
    for(const [i,character] of characters.entries()) {
      const conversation=(await call('POST','/conversations',{type,characterIds:type==='group'?characters.map(c=>c.id):[character.id]})).json();
      for(const transport of ['messages','jobs']) {
        const result=await call('POST',`/conversations/${conversation.id}/${transport}`,{content:'Speak',speakerId:character.id,mode:'manual',speakerIds:[character.id]}, {'idempotency-key':'chat-'+(++sequence)});
        assert.equal(result.statusCode,transport==='jobs'?202:200,result.body);
        if(transport==='jobs') {
          let status;
          for(let attempt=0;attempt<100;attempt++) {
            status=(await call('GET',`/jobs/${result.json().jobId}`)).json().status;
            if(['failed','succeeded'].includes(status)) break;
            await new Promise(resolve=>setTimeout(resolve,5));
          }
          assert.equal(status,'succeeded');
        }
        const history=(await call('GET',`/conversations/${conversation.id}/messages`)).json().items;
        const message=history.filter(m=>m.role==='assistant').at(-1);
        assert.equal(message.characterId,character.id);
        const task=await call('POST','/media-tasks/tts',{characterId:message.characterId,text:message.content},{'idempotency-key':'tts-'+sequence});
        assert.equal(task.statusCode,202,task.body);
        await app.media.runOnce();
        assert.equal((await call('GET',`/media-tasks/${task.json().id}`)).json().status,'succeeded');
        assert.deepEqual(ttsCalls.at(-1),{model:voices[i].model,stream:false,messages:[{role:'user',content:`Speak in ${voices[i].language}. ${voices[i].description}`},{role:'assistant',content:message.content}],audio:{format:voices[i].format,...(voices[i].voice?{voice:voices[i].voice}:{})}});
      }
    }
  }
  assert.equal(ttsCalls.length,8);
});

test('media configuration requires auth, encrypts credentials and never returns them', async (t) => {
  const { app, call, dir } = await ready(t);
  assert.equal((await app.inject({ url: '/api/v1/media-configs' })).statusCode, 401);
  const saved = await call('PUT', '/media-configs/latent', { apiKey: 'fake-latent-test-key', baseUrl: 'https://latent.moe' });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().hasApiKey, true);
  const listed = await call('GET', '/media-configs');
  assert.equal(listed.json().items.find((c) => c.provider === 'latent').hasApiKey, true);
  assert.ok(!listed.body.includes('fake-latent-test-key'));
  const db = new Database(join(dir, 'test.sqlite'), { readonly: true });
  t.after(() => db.close());
  const stored = db.prepare('SELECT encrypted_settings FROM media_configs').get().encrypted_settings;
  assert.match(stored, /^v1:/);
  assert.ok(!stored.includes('fake-latent-test-key'));
  const changed = await call('PUT', '/media-configs/latent', { baseUrl: 'https://latent.moe' });
  assert.equal(changed.json().hasApiKey, true);
});

test('configuration rejects unsafe destinations, unknown settings and unsupported MiMo modes', async (t) => {
  const { call } = await ready(t);
  for (const baseUrl of ['http://latent.moe', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://[::ffff:127.0.0.1]', 'https://169.254.169.254', 'https://user:pass@latent.moe', 'https://latent.moe?apiKey=x', 'https://latent.moe:8443', 'https://latent.moe/redirect', 'https://[2001:10::1]', 'https://[2001:20::1]', 'https://[3fff::1]']) {
    assert.equal((await call('PUT', '/media-configs/latent', { baseUrl, apiKey: 'fake' })).statusCode, 400, baseUrl);
  }
  for (const settings of [{ model: 'invented' }, { model: 'mimo-v2.5-tts-voiceclone' }, { voice: 'invented' }, { format: 'ogg' }, { customHeaders: { x: 'y' } }]) {
    assert.equal((await call('PUT', '/media-configs/mimo', { apiKey: 'fake', ...settings })).statusCode, 400);
  }
  const designed = await call('PUT', '/media-configs/mimo', { apiKey: 'fake', model: 'mimo-v2.5-tts-voicedesign', description: 'A calm warm voice' });
  assert.equal(designed.statusCode, 200);
  assert.equal(designed.json().voice, 'mimo_default'); // legacy personality writes are ignored
});

test('configuration rejects mixed public/private DNS answers', async (t) => {
  const { call } = await ready(t, { lookupFn: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }] });
  assert.equal((await call('PUT', '/media-configs/latent', { apiKey: 'fake' })).statusCode, 400);
});

test('Latent uses the verified schema, saves a private image and accounts every outgoing call', async (t) => {
  const calls = [];
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
  const { app, call, dir } = await ready(t, { fetchImpl: async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/status')) return json({ workersOnline: 1, queued: 0 });
    if (url.endsWith('/api/generate')) return json(generation('queued'), 202);
    if (url.includes('/api/media/')) return new Response(png, { headers: { 'content-type': 'image/png' } });
    return json(generation('succeeded', { artworkId, visibility: 'private' }));
  } });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake-latent-key' });
  const task = await call('POST', '/media-tasks/images', { prompt: 'a fairy', seed: Number.MAX_SAFE_INTEGER, sampler: 'res_multistep', scheduler: 'beta57' }, { 'idempotency-key': 'image-one' });
  assert.equal(task.statusCode, 202);
  const id = task.json().id;
  await app.media.runOnce();
  assert.equal(calls.length, 2);
  const submit = calls.find((c) => c.url.endsWith('/api/generate'));
  assert.equal(submit.options.headers['Idempotency-Key'], id);
  assert.deepEqual(JSON.parse(submit.options.body), { prompt: 'a fairy', seed: Number.MAX_SAFE_INTEGER, resolution: 'portrait', steps: 8, sampler: 'res_multistep', scheduler: 'beta57' });
  await app.media.runOnce({ at: Date.now() + 2500 });
  const result = (await call('GET', `/media-tasks/${id}`)).json();
  assert.equal(result.status, 'succeeded');
  assert.equal((await app.inject({ url: result.mediaUrl })).statusCode, 401);
  const asset = await call('GET', result.mediaUrl.replace('/api/v1', ''));
  assert.equal(asset.statusCode, 200);
  assert.deepEqual(asset.rawPayload, png);
  assert.match(asset.headers['cache-control'], /private.*no-store/);
  assert.equal(calls.at(-1).url, `https://latent.moe/api/media/${artworkId}?size=preview`);
  assert.equal(calls.at(-1).options.headers.authorization, 'Bearer fake-latent-key');
  for (const c of calls) assert.equal(c.options.redirect, 'error');
  assert.equal((await call('GET', '/stats')).json().apiRequests, 4);
  assert.equal((await call('GET', '/stats')).json().imageRequests, 1);
  const db = new Database(join(dir, 'test.sqlite'), { readonly: true });
  assert.deepEqual(db.prepare('SELECT category FROM provider_requests ORDER BY rowid').all().map((r) => r.category), ['image_capacity', 'image', 'image_poll', 'image_download']);
  db.close();
});

test('MiMo uses assistant text and character voice settings, caches audio and records usage', async (t) => {
  const calls = [];
  const wav = Buffer.from('RIFF0000WAVEfmt fake audio');
  const { app, call } = await ready(t, { fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', audio: { data: wav.toString('base64') } } }], usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } });
  } });
  await call('PUT', '/media-configs/mimo', { apiKey: 'fake-mimo-key' });
  const character = (await call('POST', '/characters', { name: 'Fairy' })).json();
  const voice = await call('PUT', `/characters/${character.id}/voice`, { voice: 'Mia', language: 'English', description: 'Soft and calm' });
  assert.equal(voice.statusCode, 200);
  const first = await call('POST', '/media-tasks/tts', { text: 'Hello', characterId: character.id }, { 'idempotency-key': 'tts-1' });
  assert.equal(first.statusCode, 202);
  await app.media.runOnce();
  const result = (await call('GET', `/media-tasks/${first.json().id}`)).json();
  assert.equal(result.status, 'succeeded');
  assert.equal(calls[0].url, 'https://api.xiaomimimo.com/v1/chat/completions');
  assert.equal(calls[0].options.headers['api-key'], 'fake-mimo-key');
  assert.deepEqual(JSON.parse(calls[0].options.body), { model: 'mimo-v2.5-tts', stream: false, messages: [{ role: 'user', content: 'Speak in English. Soft and calm' }, { role: 'assistant', content: 'Hello' }], audio: { format: 'wav', voice: 'Mia' } });
  const cached = await call('POST', '/media-tasks/tts', { text: 'Hello', characterId: character.id }, { 'idempotency-key': 'tts-2' });
  assert.equal(cached.json().status, 'succeeded');
  assert.equal(cached.json().assetId, result.assetId);
  await app.media.runOnce();
  assert.equal(calls.length, 1);
  assert.deepEqual((await call('GET', result.mediaUrl.replace('/api/v1', ''))).rawPayload, wav);
  assert.equal((await call('GET', `/stats?characterId=${character.id}`)).json().totalTokens, 20);
  await call('PUT', `/characters/${character.id}/voice`, { voice: 'Chloe', description: 'Soft and calm' });
  const changed = await call('POST', '/media-tasks/tts', { text: 'Hello', characterId: character.id }, { 'idempotency-key': 'tts-3' });
  assert.equal(changed.json().status, 'pending');
  await app.media.runOnce();
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(calls[1].options.body).audio.voice, 'Chloe');
});

test('Latent cancellation and poll exhaustion are durable and do not resubmit', async (t) => {
  const calls = [];
  const { app, call, dir } = await ready(t, { fetchImpl: async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/status')) return json({ workersOnline: 1, queued: 0 });
    if (url.endsWith('/cancel')) return json({ ok: true });
    return json(generation('running'), url.endsWith('/api/generate') ? 202 : 200);
  } });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  const first = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'cancel-one' })).json();
  await app.media.runOnce();
  const cancel = await call('POST', `/media-tasks/${first.id}/cancel`, {});
  assert.equal(cancel.statusCode, 202);
  await app.media.runOnce({ at: Date.now() + 3000 });
  assert.equal((await call('GET', `/media-tasks/${first.id}`)).json().status, 'cancelled');
  assert.equal(calls.filter((c) => c.url.endsWith('/cancel')).length, 1);
  const second = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'exhaust' })).json();
  await app.media.runOnce();
  const db = new Database(join(dir, 'test.sqlite'));
  db.prepare('UPDATE media_tasks SET poll_count=150,next_at=0 WHERE id=?').run(second.id);
  db.close();
  await app.media.runOnce();
  assert.equal((await call('GET', `/media-tasks/${second.id}`)).json().status, 'timed_out');
  const count = calls.length;
  await app.media.runOnce({ at: Date.now() + 1000000 });
  assert.equal(calls.length, count);
  assert.equal(calls.filter((c) => c.url.endsWith('/api/generate')).length, 2);
  assert.equal(calls.filter((c) => c.url.endsWith('/cancel')).length, 2);
});

test('uncertain Latent submission retries only explicitly with the same upstream idempotency key', async (t) => {
  let submits = 0; const keys = [];
  const { app, call } = await ready(t, { fetchImpl: async (url, options) => {
    if (url.endsWith('/status')) return json({ workersOnline: 1, queued: 0 });
    if (url.endsWith('/api/generate')) {
      submits++; keys.push(options.headers['Idempotency-Key']);
      if (submits === 1) throw new Error('socket closed with fake-secret in provider error');
      return json(generation('queued'), 202);
    }
    return json(generation('queued'));
  } });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  const task = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'uncertain' })).json();
  await app.media.runOnce();
  const uncertain = await call('GET', `/media-tasks/${task.id}`);
  assert.equal(uncertain.json().status, 'uncertain');
  assert.ok(!uncertain.body.includes('fake-secret'));
  await app.media.runOnce({ at: Date.now() + 100000 });
  assert.equal(submits, 1);
  const retry = await call('POST', `/media-tasks/${task.id}/retry`, {});
  assert.equal(retry.statusCode, 202);
  await app.media.runOnce({ at: Date.now() + 3000 });
  assert.deepEqual(keys, [task.id, task.id]);
});

test('Latent rejects invalid limits and null enums before any provider call, and binds idempotency to input', async (t) => {
  let calls = 0;
  const { call } = await ready(t, { fetchImpl: async () => { calls++; throw new Error('unexpected'); } });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  const invalid = [{ prompt: '' }, { prompt: 'x'.repeat(2001) }, { negativePrompt: 'x'.repeat(2001) }, { steps: 7 }, { steps: 13 }, { steps: 8.5 }, { seed: -1 }, { seed: Number.MAX_SAFE_INTEGER + 1 }, { sampler: 'euler_a' }, { scheduler: 'normal' }, { resolution: '1024x1024' }, { model: 'anima' }, { cfg: 7 }, { preset: 'euler-normal' }, { steps: null }, { sampler: null }, { resolution: null }];
  for (const [index, value] of invalid.entries()) {
    const response = await call('POST', '/media-tasks/images', { prompt: 'a fairy', ...value }, { 'idempotency-key': `bad-${index}` });
    assert.equal(response.statusCode, 400, JSON.stringify(value));
  }
  assert.equal((await call('POST', '/media-tasks/images', { prompt: 'a fairy' })).statusCode, 400);
  const first = await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'one' });
  const replay = await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'one' });
  assert.equal(replay.json().id, first.json().id);
  assert.equal((await call('POST', '/media-tasks/images', { prompt: 'another' }, { 'idempotency-key': 'one' })).statusCode, 409);
  assert.equal(calls, 0);
});

test('completed provider image is not locally succeeded until bytes have been persisted', async (t) => {
  let release;
  const image = new Promise((resolve) => { release = resolve; });
  const { app, call } = await ready(t, { fetchImpl: async (url) => {
    if (url.endsWith('/status')) return json({ workersOnline: 1, queued: 0 });
    if (url.includes('/api/media/')) return image;
    return json(generation('succeeded', { artworkId }), 202);
  } });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  const task = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'download' })).json();
  const worker = app.media.runOnce();
  for (let i = 0; i < 20; i++) {
    if ((await call('GET', `/media-tasks/${task.id}`)).json().status !== 'pending') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const during = (await call('GET', `/media-tasks/${task.id}`)).json();
  release(new Response(Buffer.from('89504e470d0a1a0a', 'hex')));
  await worker;
  assert.equal(during.status, 'downloading');
  assert.equal(during.assetId, null);
  assert.equal((await call('GET', `/media-tasks/${task.id}`)).json().status, 'succeeded');
});

test('cancelling during Latent capacity check prevents the paid submission', async (t) => {
  let release; let started;
  const began = new Promise((resolve) => { started = resolve; });
  const capacity = new Promise((resolve) => { release = resolve; });
  let submits = 0;
  const { app, call } = await ready(t, { fetchImpl: async (url) => {
    if (url.endsWith('/status')) { started(); return capacity; }
    submits++; return json(generation('queued'), 202);
  } });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  const task = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'cancel-during-capacity' })).json();
  const worker = app.media.runOnce();
  await began;
  await call('POST', `/media-tasks/${task.id}/cancel`, {});
  release(json({ workersOnline: 1, queued: 0 }));
  await worker;
  await app.media.runOnce({ at: Date.now() + 3000 });
  assert.equal(submits, 0);
  assert.equal((await call('GET', `/media-tasks/${task.id}`)).json().status, 'cancelled');
});

test('simultaneous TTS tasks reuse a completed audio cache rather than paying twice', async (t) => {
  let calls = 0;
  const { app, call } = await ready(t, { fetchImpl: async () => {
    calls++;
    return json({ choices: [{ finish_reason: 'stop', message: { audio: { data: Buffer.from('RIFF0000WAVEaudio').toString('base64') } } }] });
  } });
  await call('PUT', '/media-configs/mimo', { apiKey: 'fake' });
  const first = (await call('POST', '/media-tasks/tts', { text: 'hello' }, { 'idempotency-key': 'pending-one' })).json();
  const second = (await call('POST', '/media-tasks/tts', { text: 'hello' }, { 'idempotency-key': 'pending-two' })).json();
  await app.media.runOnce();
  assert.equal(calls, 1);
  const a = (await call('GET', `/media-tasks/${first.id}`)).json();
  const b = (await call('GET', `/media-tasks/${second.id}`)).json();
  assert.equal(a.assetId, b.assetId);
  assert.equal(b.status, 'succeeded');
});

test('voice design sends only supported audio fields and rejects an explicit preset voice', async (t) => {
  let body;
  const { app, call } = await ready(t, { fetchImpl: async (_url, options) => {
    body = JSON.parse(options.body);
    return json({ choices: [{ finish_reason: 'stop', message: { audio: { data: Buffer.from('RIFF0000WAVEaudio').toString('base64') } } }] });
  } });
  const invalid = await call('PUT', '/media-configs/mimo', { apiKey: 'fake', model: 'mimo-v2.5-tts-voicedesign', description: 'A warm voice', voice: 'Mia' });
  assert.equal(invalid.statusCode, 400);
  assert.equal((await call('PUT', '/media-configs/mimo', { apiKey: 'fake', model: 'mimo-v2.5-tts-voicedesign', description: 'A warm voice' })).statusCode, 200);
  const character = (await call('POST', '/characters', { name: 'Designer', voice: { model: 'mimo-v2.5-tts-voicedesign', description: 'A warm voice' } })).json();
  const task = await call('POST', '/media-tasks/tts', { text: 'Hello', characterId: character.id }, { 'idempotency-key': 'designed' });
  await app.media.runOnce();
  assert.equal((await call('GET', `/media-tasks/${task.json().id}`)).json().status, 'succeeded');
  assert.deepEqual(body.audio, { format: 'wav' });
  assert.deepEqual(body.messages, [{ role: 'user', content: 'Speak in Chinese. A warm voice' }, { role: 'assistant', content: 'Hello' }]);
});

test('bounded but realistically sized MiMo base64 audio decodes without regex stack exhaustion', async (t) => {
  const wav = Buffer.alloc(512000);
  wav.write('RIFF'); wav.write('WAVE', 8);
  const { app, call } = await ready(t, { fetchImpl: async () => json({ choices: [{ finish_reason: 'stop', message: { audio: { data: wav.toString('base64') } } }] }) });
  await call('PUT', '/media-configs/mimo', { apiKey: 'fake' });
  const task = (await call('POST', '/media-tasks/tts', { text: 'Hello' }, { 'idempotency-key': 'large-audio' })).json();
  await app.media.runOnce();
  const result = (await call('GET', `/media-tasks/${task.id}`)).json();
  assert.equal(result.status, 'succeeded');
  assert.deepEqual((await call('GET', result.mediaUrl.replace('/api/v1', ''))).rawPayload, wav);
});

test('missing cached audio is regenerated rather than returning a broken successful task', async (t) => {
  let count = 0;
  const { app, call, dir } = await ready(t, { fetchImpl: async () => {
    count++; return json({ choices: [{ finish_reason: 'stop', message: { audio: { data: Buffer.from('RIFF0000WAVEaudio').toString('base64') } } }] });
  } });
  await call('PUT', '/media-configs/mimo', { apiKey: 'fake' });
  const a = (await call('POST', '/media-tasks/tts', { text: 'Hi' }, { 'idempotency-key': 'cache-present' })).json();
  await app.media.runOnce();
  const saved = (await call('GET', `/media-tasks/${a.id}`)).json();
  rmSync(join(dir, 'media', saved.assetId));
  const b = (await call('POST', '/media-tasks/tts', { text: 'Hi' }, { 'idempotency-key': 'cache-missing' })).json();
  assert.equal(b.status, 'pending');
  await app.media.runOnce();
  assert.equal(count, 2);
  const regenerated = (await call('GET', `/media-tasks/${b.id}`)).json();
  assert.equal(regenerated.status, 'succeeded');
  assert.notEqual(regenerated.assetId, saved.assetId);
});

test('DNS is revalidated before every call, including private authenticated media downloads', async (t) => {
  let dnsPublic = true; const urls = [];
  const { app, call } = await ready(t, {
    lookupFn: async () => [{ address: dnsPublic ? '93.184.216.34' : '169.254.169.254', family: 4 }],
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.endsWith('/status')) return json({ workersOnline: 1, queued: 0 });
      dnsPublic = false;
      return json(generation('succeeded', { artworkId, imageUrl: 'http://127.0.0.1/steal' }), 202);
    },
  });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  const task = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'dns-rebind' })).json();
  await app.media.runOnce();
  const result = (await call('GET', `/media-tasks/${task.id}`)).json();
  assert.equal(result.status, 'failed');
  assert.equal(result.error, 'unsafe_media_host');
  assert.equal(result.assetId, null);
  assert.deepEqual(urls, ['https://latent.moe/api/generate/status', 'https://latent.moe/api/generate']);
  assert.equal((await call('GET', '/stats')).json().apiRequests, 2);
});

test('redirecting or oversized media responses are rejected without following provider URLs', async (t) => {
  let mode = 'redirect'; const urls = [];
  const { app, call } = await ready(t, { fetchImpl: async (url) => {
    urls.push(url);
    if (url.endsWith('/status')) return json({ workersOnline: 1, queued: 0 });
    if (url.includes('/api/media/')) return mode === 'redirect'
      ? new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/credentials' } })
      : new Response('too large', { headers: { 'content-length': String(21 * 1024 * 1024) } });
    return json(generation('succeeded', { artworkId }), 202);
  } });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  for (const value of ['redirect', 'oversize']) {
    mode = value;
    const task = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': value })).json();
    await app.media.runOnce();
    const result = (await call('GET', `/media-tasks/${task.id}`)).json();
    assert.equal(result.status, 'failed');
    assert.equal(result.assetId, null);
    assert.equal(result.error, value === 'redirect' ? 'provider_http_302' : 'provider_response_too_large');
  }
  assert.equal(urls.length, 6);
  assert.ok(urls.every((url) => url.startsWith('https://latent.moe/')));
});

test('queue rejection honours Retry-After and never retries paid submissions automatically', async (t) => {
  let calls = 0;
  const { app, call } = await ready(t, { fetchImpl: async (url) => {
    calls++;
    if (url.endsWith('/status')) return json({ workersOnline: 1, queued: 0 });
    return new Response(JSON.stringify({ error: 'queue_full', message: 'sensitive upstream body' }), { status: 503, headers: { 'retry-after': '60' } });
  } });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  const task = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'busy' })).json();
  await app.media.runOnce();
  const failed = await call('GET', `/media-tasks/${task.id}`);
  assert.equal(failed.json().error, 'provider_http_503');
  assert.ok(!failed.body.includes('sensitive upstream body'));
  const retry = await call('POST', `/media-tasks/${task.id}/retry`, {});
  assert.equal(retry.statusCode, 429);
  assert.ok(Number(retry.headers['retry-after']) > 0);
  await app.media.runOnce({ at: Date.now() + 1000000 });
  assert.equal(calls, 2);
});

test('restart resumes known Latent jobs and does not replay an interrupted MiMo submission', async (t) => {
  const calls = [];
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.endsWith('/status')) return json({ workersOnline: 1, queued: 0 });
    if (url.endsWith('/api/generate')) return json(generation('queued'), 202);
    if (url.includes('/api/media/')) return new Response(png);
    return json(generation('succeeded', { artworkId }));
  };
  const { app, call, dir, headers } = await ready(t, { fetchImpl });
  await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  await call('PUT', '/media-configs/mimo', { apiKey: 'fake' });
  const image = (await call('POST', '/media-tasks/images', { prompt: 'a fairy' }, { 'idempotency-key': 'restart-image' })).json();
  await app.media.runOnce();
  const speech = (await call('POST', '/media-tasks/tts', { text: 'Hello' }, { 'idempotency-key': 'interrupted-tts' })).json();
  await app.close();
  const db = new Database(join(dir, 'test.sqlite'));
  db.prepare("UPDATE media_tasks SET status='submitting',lease_until=0,next_at=0 WHERE id=?").run(speech.id);
  db.close();
  const resumed = await createApp({ dbPath: join(dir, 'test.sqlite'), masterKey, setupToken: 'media-test-setup-token', lookupFn: publicLookup, fetchImpl });
  try {
    await resumed.media.runOnce({ at: Date.now() + 3000 });
    const get = (path) => resumed.inject({ url: `/api/v1${path}`, headers });
    const result = (await get(`/media-tasks/${image.id}`)).json();
    assert.equal(result.status, 'succeeded');
    assert.deepEqual((await get(result.mediaUrl.replace('/api/v1', ''))).rawPayload, png);
    assert.equal((await get(`/media-tasks/${speech.id}`)).json().status, 'uncertain');
    assert.equal(calls.filter((url) => url.endsWith('/api/generate')).length, 1);
    assert.equal(calls.filter((url) => url.includes('/chat/completions')).length, 0);
    const retry = await resumed.inject({ method: 'POST', url: `/api/v1/media-tasks/${speech.id}/retry`, headers, payload: {} });
    assert.equal(retry.statusCode, 409);
  } finally { await resumed.close(); }
});

test('authenticated media and task reads are scoped to their owner', async (t) => {
  const { createHash } = await import('node:crypto');
  const { app, call, dir } = await ready(t, { fetchImpl: async () => json({ choices: [{ finish_reason: 'stop', message: { audio: { data: Buffer.from('RIFF0000WAVEaudio').toString('base64') } } }] }) });
  await call('PUT', '/media-configs/mimo', { apiKey: 'fake' });
  const task = (await call('POST', '/media-tasks/tts', { text: 'Private' }, { 'idempotency-key': 'private' })).json();
  await app.media.runOnce();
  const result = (await call('GET', `/media-tasks/${task.id}`)).json();
  const db = new Database(join(dir, 'test.sqlite'));
  const timestamp = new Date().toISOString();
  db.prepare('INSERT INTO users VALUES(?,?,?,?)').run('other-owner', 'other-owner', 'not-a-real-password-hash', timestamp);
  db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(createHash('sha256').update('fake-other-session').digest('hex'), 'other-owner', new Date(Date.now() + 60000).toISOString(), timestamp);
  db.close();
  const other = { authorization: 'Bearer fake-other-session' };
  assert.equal((await app.inject({ url: `/api/v1/media-tasks/${task.id}`, headers: other })).statusCode, 404);
  assert.equal((await app.inject({ url: result.mediaUrl, headers: other })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/media-tasks/${task.id}/cancel`, headers: other, payload: {} })).statusCode, 404);
  const configs = (await app.inject({ url: '/api/v1/media-configs', headers: other })).json();
  assert.ok(configs.items.every((config) => config.hasApiKey === false));
});

test('native media transport pins DNS on the TLS request and handles no-content responses safely', async () => {
  const media = await import('../src/media.mjs');
  const { EventEmitter } = await import('node:events');
  const { Readable } = await import('node:stream');
  assert.equal(typeof media.pinnedFetch, 'function');
  let inspected = false;
  const requestImpl = (url, options, receive) => {
    assert.equal(url.hostname, 'latent.moe');
    assert.equal(options.agent, false);
    options.lookup('latent.moe', { all: true }, (error, answers) => {
      assert.equal(error, null);
      assert.deepEqual(answers, [{ address: '93.184.216.34', family: 4 }]);
      inspected = true;
    });
    const request = new EventEmitter();
    request.end = () => {
      const response = Readable.from([]);
      response.statusCode = 204;
      response.headers = {};
      receive(response);
    };
    return request;
  };
  const result = await media.pinnedFetch(new URL('https://latent.moe/api/generate/status'), { method: 'GET', headers: {}, signal: new AbortController().signal }, { address: '93.184.216.34', family: 4 }, requestImpl);
  assert.equal(result.status, 204);
  assert.equal(result.body, null);
  assert.equal(inspected, true);
});

test('provider DNS resolution is bounded instead of holding the worker forever', async (t) => {
  const { call } = await ready(t, { lookupFn: async () => new Promise((resolve) => setTimeout(() => resolve([{ address: '93.184.216.34', family: 4 }]), 5500)) });
  const saved = await call('PUT', '/media-configs/latent', { apiKey: 'fake' });
  assert.equal(saved.statusCode, 400);
  assert.equal(saved.json().message, 'media_dns_timeout');
});

test('cancelling TTS during DNS preflight prevents its paid HTTP request', async (t) => {
  let lookups = 0; let release; let began;
  const started = new Promise((resolve) => { began = resolve; });
  const waiting = new Promise((resolve) => { release = resolve; });
  let paidCalls = 0;
  const { app, call } = await ready(t, {
    lookupFn: async () => { lookups++; if (lookups === 2) { began(); return waiting; } return publicLookup(); },
    fetchImpl: async () => { paidCalls++; return json({ choices: [{ finish_reason: 'stop', message: { audio: { data: Buffer.from('RIFF0000WAVEaudio').toString('base64') } } }] }); },
  });
  await call('PUT', '/media-configs/mimo', { apiKey: 'fake' });
  const task = (await call('POST', '/media-tasks/tts', { text: 'Hello' }, { 'idempotency-key': 'cancel-during-dns' })).json();
  const worker = app.media.runOnce();
  await started;
  await call('POST', `/media-tasks/${task.id}/cancel`, {});
  release(await publicLookup());
  await worker;
  assert.equal(paidCalls, 0);
  assert.equal((await call('GET', `/media-tasks/${task.id}`)).json().status, 'cancelled');
});
