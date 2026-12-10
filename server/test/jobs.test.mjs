import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createApp } from '../src/app.mjs';

const masterKey = Buffer.alloc(32, 8);
const lookupFn = async () => [{ address: '203.0.113.10', family: 4 }];
const payload = (text = 'reply') => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 } })}\n\ndata: [DONE]\n\n`;
const response = (text) => new Response(payload(text), { headers: { 'content-type': 'text/event-stream' } });
async function fixture(t, { fetchImpl = async () => response('reply'), dbPath = ':memory:', count = 4 } = {}) {
  const app = await createApp({ dbPath, masterKey, setupToken: 'setup-test-token', fetchImpl, lookupFn });
  t.after(() => app.close());
  const setup = await app.inject({ method: 'POST', url: '/api/v1/setup', payload: { setupToken: 'setup-test-token', username: 'owner', password: 'a-long-test-password' } });
  const headers = { authorization: 'Bearer ' + setup.json().accessToken };
  const chars = [];
  for (let i = 0; i < count; i++) {
    const p = await app.inject({ method: 'POST', url: '/api/v1/llm-api-profiles', headers, payload: { name: `Profile ${i}`, baseUrl: `https://llm${i}.example.com/v1`, apiKey: `secret-${i}`, defaultModel: `model-${i}` } });
    const c = await app.inject({ method: 'POST', url: '/api/v1/characters', headers, payload: { name: `Member${i}`, systemPrompt: `persona-${i}`, llmProfileId: p.json().id } });
    chars.push(c.json());
  }
  const conv = await app.inject({ method: 'POST', url: '/api/v1/conversations', headers, payload: { type: count === 1 ? 'private' : 'group', characterIds: chars.map(c => c.id) } });
  const id = conv.json().id;
  const send = (data = {}, key = 'key-1') => app.inject({ method: 'POST', url: `/api/v1/conversations/${id}/jobs`, headers: { ...headers, 'idempotency-key': key }, payload: { content: 'hello', ...data } });
  const get = (jobId) => app.inject({ method: 'GET', url: `/api/v1/jobs/${jobId}`, headers });
  const history = async () => (await app.inject({ method: 'GET', url: `/api/v1/conversations/${id}/messages`, headers })).json().items;
  return { app, headers, chars, id, send, get, history };
}
async function until(fn) {
  for (let i = 0; i < 300; i++) { const result = await fn(); if (result) return result; await new Promise(r => setTimeout(r, 5)); }
  throw new Error('Timed out waiting for job');
}
async function completed(f, jobId) {
  return until(async () => { const r = await f.get(jobId); const j = r.json(); return ['succeeded','failed','cancelled','uncertain'].includes(j.status) && j; });
}

test('queued durable jobs freeze generation settings at acceptance', async t => {
  let release; const gate=new Promise(resolve=>{release=resolve});
  const calls=[];
  const f=await fixture(t,{count:1,fetchImpl:async(url,options)=>{calls.push(JSON.parse(options.body));await gate;return response('fixed')}});
  t.after(()=>release());
  const p=f.chars[0].llmProfileId;
  await f.app.inject({method:'PUT',url:`/api/v1/llm-api-profiles/${p}/model-generation`,headers:f.headers,payload:{modelId:f.chars[0].effectiveModel,dialect:'openai-compatible',parameters:{temperature:0,max_tokens:321}}});
  const accepted=(await f.send()).json();
  await f.app.inject({method:'PUT',url:`/api/v1/llm-api-profiles/${p}/model-generation`,headers:f.headers,payload:{modelId:f.chars[0].effectiveModel,dialect:'openai-compatible',parameters:{temperature:1,max_tokens:654}}});
  await until(()=>calls.length===1);
  assert.equal(calls[0].temperature,0);assert.equal(calls[0].max_tokens,321);
  release();assert.equal((await completed(f,accepted.jobId)).status,'succeeded');
});

test('acceptance atomically persists one user message and job and deduplicates before ack', async t => {
  let release;
  const gate = new Promise(r => { release = r; });
  let calls = 0;
  const f = await fixture(t, { count: 1, fetchImpl: async () => { calls++; await gate; return response('ok'); } });
  t.after(() => release());
  const accepted = await f.send();
  assert.equal(accepted.statusCode, 202, accepted.body);
  const job = accepted.json();
  assert.ok(job.jobId); assert.ok(job.messageId);
  assert.equal((await f.get(job.jobId)).statusCode, 200);
  const replay = await f.send();
  assert.equal(replay.statusCode, 202);
  assert.equal(replay.json().jobId, job.jobId);
  assert.equal((await f.history()).filter(m => m.role === 'user').length, 1);
  const conflict = await f.send({ content: 'changed' });
  assert.equal(conflict.statusCode, 409);
  release();
  assert.equal((await completed(f, job.jobId)).status, 'succeeded');
  assert.equal(calls, 1);
});

test('natural selection caps at three sequential replies with each own profile and prior replies', async t => {
  const calls = [];
  const f = await fixture(t, { fetchImpl: async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return response(`answer-${calls.length}`);
  } });
  const accepted = (await f.send()).json();
  assert.equal(accepted.selectedCharacterIds.length, 3);
  const final = await completed(f, accepted.jobId);
  assert.equal(final.status, 'succeeded');
  assert.equal(calls.length, 3);
  for (let i = 0; i < 3; i++) {
    const c = f.chars.find(c => c.id === accepted.selectedCharacterIds[i]);
    const n = f.chars.indexOf(c);
    assert.equal(calls[i].url, `https://llm${n}.example.com/v1/chat/completions`);
    assert.equal(calls[i].options.headers.authorization, `Bearer secret-${n}`);
    assert.equal(calls[i].body.model, `model-${n}`);
    assert.match(calls[i].body.messages[0].content, new RegExp(`persona-${n}`));
    for (let j = 1; j <= i; j++) assert.ok(calls[i].body.messages.some(m => m.content.includes(`answer-${j}`)));
  }
  assert.equal((await f.history()).filter(m => m.role === 'assistant').length, 3);
});

test('mentions win over natural, manual is exact, selections dedupe and reject nonmembers', async t => {
  const f = await fixture(t);
  const mentioned = (await f.send({ content: '@Member2 @Member1 @Member2 hello' })).json();
  assert.deepEqual(mentioned.selectedCharacterIds, [f.chars[2].id, f.chars[1].id]);
  await completed(f, mentioned.jobId);
  const manual = (await f.send({ mode: 'manual', speakerIds: [f.chars[3].id, f.chars[3].id], content: '@Member0 ignore this mention' }, 'manual')).json();
  assert.deepEqual(manual.selectedCharacterIds, [f.chars[3].id]);
  await completed(f, manual.jobId);
  for (const body of [{ mode:'manual', speakerIds:['outsider'] }, { mode:'manual', speakerIds:[] }, { mode:'bogus' }, { mode:'manual', speakerIds:'invalid' }, { content:'@unknown hello' }]) {
    const r = await f.send(body, JSON.stringify(body));
    assert.ok([400,403].includes(r.statusCode), r.body);
  }
  const capped = (await f.send({ mode:'manual', speakerIds:f.chars.map(c => c.id) }, 'cap')).json();
  assert.deepEqual(capped.selectedCharacterIds, f.chars.slice(0,3).map(c => c.id));
  await completed(f, capped.jobId);
});

test('failed speaker is recorded without invented text; later speaker continues and events replay by cursor', async t => {
  let calls = 0;
  const f = await fixture(t, { count: 2, fetchImpl: async () => ++calls === 1 ? new Response('no', { status: 503 }) : response('second survived') });
  const accepted = (await f.send({ mode:'manual', speakerIds:f.chars.map(c => c.id) })).json();
  const job = await completed(f, accepted.jobId);
  assert.equal(job.status, 'failed');
  assert.deepEqual(job.members.map(m => m.status), ['failed','succeeded']);
  const history = await f.history();
  assert.equal(history.filter(m => m.role === 'assistant').length, 1);
  assert.equal(history.at(-1).content, 'second survived');
  const events = await f.app.inject({ method:'GET', url:`/api/v1/jobs/${job.jobId}/events`, headers:f.headers });
  assert.equal(events.statusCode, 200);
  const items = events.json().items;
  assert.ok(items.some(e => e.type === 'member.failed'));
  assert.ok(items.some(e => e.type === 'delta' && e.text === 'second survived'));
  assert.equal(items.at(-1).type, 'job.failed');
  assert.deepEqual(items.map(e => e.cursor), Array.from({ length:items.length }, (_,i) => i + 1));
  const replay = await f.app.inject({ method:'GET', url:`/api/v1/jobs/${job.jobId}/events?after=${items[1].cursor}`, headers:f.headers });
  assert.deepEqual(replay.json().items, items.slice(2));
  const stats = (await f.app.inject({ method:'GET', url:'/api/v1/stats', headers:f.headers })).json();
  assert.equal(stats.apiRequests, 2); assert.equal(stats.totalTokens, 9);
});

test('new input cancels not-started old speakers and serializes the latest turn behind the active call', async t => {
  let release; const gate = new Promise(r => { release = r; });
  const calls = [];
  const f = await fixture(t, { fetchImpl: async (url, options) => {
    calls.push(JSON.parse(options.body));
    if (calls.length === 1) await gate;
    return response(`result-${calls.length}`);
  } });
  t.after(() => release());
  const first = (await f.send({ mode:'manual', speakerIds:f.chars.slice(0,3).map(c => c.id), content:'old' })).json();
  await until(() => calls.length === 1);
  const middle = (await f.send({ mode:'manual', speakerIds:[f.chars[1].id], content:'middle' }, 'middle')).json();
  const latest = (await f.send({ mode:'manual', speakerIds:[f.chars[3].id], content:'latest' }, 'latest')).json();
  try { assert.equal(calls.length, 1); } finally { release(); }
  assert.equal((await completed(f, first.jobId)).status, 'cancelled');
  assert.equal((await completed(f, middle.jobId)).status, 'cancelled');
  assert.equal((await completed(f, latest.jobId)).status, 'succeeded');
  assert.equal(calls.length, 2);
  assert.ok(calls[1].messages.some(m => m.content.includes('result-1')));
  assert.equal((await f.get(first.jobId)).json().members.filter(m => m.status === 'cancelled').length, 2);
});

test('explicit stop aborts only the task, persists partial text and known usage, and skips other speakers', async t => {
  let calls = 0; let signal; let upstream;
  t.after(() => { try { upstream?.close(); } catch {} });
  const f = await fixture(t, { fetchImpl: async (url, options) => {
    calls++; signal = options.signal;
    if (calls > 1) return response('unexpected');
    return new Response(new ReadableStream({ start(controller) {
      upstream = controller;
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"partial"}}],"usage":{"prompt_tokens":7,"completion_tokens":1,"total_tokens":8}}\n\n'));
    } }));
  } });
  const accepted = (await f.send()).json();
  await until(async () => (await f.get(accepted.jobId)).json().members?.[0].text === 'partial');
  const stop = await f.app.inject({ method:'POST', url:`/api/v1/jobs/${accepted.jobId}/stop`, headers:f.headers });
  assert.equal(stop.statusCode, 200);
  const job = await completed(f, accepted.jobId);
  assert.equal(job.status, 'cancelled'); assert.equal(signal.aborted, true);
  assert.equal(calls, 1);
  assert.equal(job.members[0].text, 'partial');
  assert.equal(job.members[0].usage.totalTokens, 8);
  assert.equal((await f.history()).at(-1).content, 'partial');
  assert.equal((await f.app.inject({ method:'POST', url:`/api/v1/jobs/${accepted.jobId}/stop`, headers:f.headers })).statusCode, 200);
});

test('SSE disconnect does not stop paid work and Last-Event-ID replays only newer durable events', async t => {
  let release; const gate = new Promise(r => { release = r; });
  t.after(() => release());
  let calls = 0;
  const f = await fixture(t, { count:1, fetchImpl: async () => { calls++; await gate; return response('offline reply'); } });
  const accepted = (await f.send()).json();
  await until(() => calls === 1);
  const address = await f.app.listen({ host:'127.0.0.1',port:0 });

  const controller = new AbortController();
  const stream = await fetch(`${address}/api/v1/jobs/${accepted.jobId}/events`, { headers:{ ...f.headers, accept:'text/event-stream', connection:'close' }, signal:controller.signal });
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);

  assert.match(first, /id: 1/);
  controller.abort();
  await reader.cancel().catch(() => {});

  release();
  assert.equal((await completed(f,accepted.jobId)).status, 'succeeded');

  const replay = await f.app.inject({ method:'GET', url:`/api/v1/jobs/${accepted.jobId}/events`, headers:{ ...f.headers, accept:'text/event-stream', 'last-event-id':'1' } });
  assert.match(replay.body, /offline reply/);
  assert.doesNotMatch(replay.body, /id: 1\n/);
  assert.match(replay.body, /event: job.succeeded/);
  assert.equal(calls, 1);
});

test('restart fences an interrupted paid request as uncertain without automatic retry', async t => {
  const dir = mkdtempSync(join(tmpdir(),'jobs-restart-')); t.after(() => rmSync(dir,{ recursive:true,force:true }));
  const dbPath = join(dir,'app.sqlite');
  const f = await fixture(t, { dbPath, count:1 });
  const accepted = (await f.send()).json();
  await completed(f,accepted.jobId);
  await f.app.close();
  const db = new Database(dbPath);
  const member = db.prepare('SELECT * FROM generation_job_members WHERE job_id=?').get(accepted.jobId);
  db.prepare('DELETE FROM messages WHERE id=?').run(member.message_id);
  db.prepare("UPDATE generation_job_members SET status='running',text='crash partial',message_id=NULL WHERE job_id=?").run(accepted.jobId);
  db.prepare("UPDATE provider_requests SET status='running',finished_at=NULL WHERE id=?").run(member.request_id);
  db.prepare("UPDATE generation_jobs SET status='running' WHERE id=?").run(accepted.jobId);
  db.close();
  let calls = 0;
  const app = await createApp({ dbPath,masterKey,setupToken:'setup-test-token',lookupFn,fetchImpl:async () => { calls++; return response('DUPLICATE'); } });
  t.after(() => app.close());
  const recovered = (await app.inject({ method:'GET',url:`/api/v1/jobs/${accepted.jobId}`,headers:f.headers })).json();
  assert.equal(recovered.status,'uncertain');
  assert.equal(recovered.members[0].status,'uncertain');
  assert.equal(recovered.members[0].text,'crash partial');
  assert.equal(calls,0);
  const replay = await app.inject({ method:'POST',url:`/api/v1/conversations/${f.id}/jobs`,headers:{ ...f.headers,'idempotency-key':'key-1' },payload:{ content:'hello' } });
  assert.equal(replay.json().jobId,accepted.jobId); assert.equal(replay.json().status,'uncertain');
  assert.equal(calls,0);
});

test('restart resumes an accepted but never dispatched job exactly once', async t => {
  const dir = mkdtempSync(join(tmpdir(),'jobs-queued-')); t.after(() => rmSync(dir,{ recursive:true,force:true }));
  const dbPath = join(dir,'app.sqlite');
  const f = await fixture(t, { dbPath,count:1 });
  const accepted = (await f.send()).json();
  await completed(f,accepted.jobId); await f.app.close();
  const db = new Database(dbPath);
  const m = db.prepare('SELECT * FROM generation_job_members WHERE job_id=?').get(accepted.jobId);
  db.prepare('DELETE FROM messages WHERE id=?').run(m.message_id);
  db.prepare('DELETE FROM provider_requests WHERE id=?').run(m.request_id);
  db.prepare("UPDATE generation_job_members SET status='queued',text='',request_id=NULL,message_id=NULL,usage_json='{}' WHERE job_id=?").run(accepted.jobId);
  db.prepare('DELETE FROM generation_job_events WHERE job_id=? AND cursor>1').run(accepted.jobId);
  db.prepare("UPDATE generation_jobs SET status='queued' WHERE id=?").run(accepted.jobId); db.close();
  let calls = 0;
  const app = await createApp({ dbPath,masterKey,setupToken:'setup-test-token',lookupFn,fetchImpl:async () => { calls++; return response('recovered'); } });
  t.after(() => app.close());
  const get = jobId => app.inject({ method:'GET',url:`/api/v1/jobs/${jobId}`,headers:f.headers });
  const job = await completed({ get },accepted.jobId);
  assert.equal(job.status,'succeeded'); assert.equal(calls,1);
  const history = (await app.inject({ method:'GET',url:`/api/v1/conversations/${f.id}/messages`,headers:f.headers })).json().items;
  assert.deepEqual(history.map(m => m.content),['hello','recovered']);
});

test('new member history is sequence-bound and excludes old summaries, old group facts and private memory', async t => {
  const dir = mkdtempSync(join(tmpdir(),'jobs-privacy-')); t.after(() => rmSync(dir,{ recursive:true,force:true }));
  const dbPath = join(dir,'app.sqlite'); const calls = [];
  const f = await fixture(t,{ dbPath,count:2,fetchImpl:async (url,options) => { calls.push(JSON.parse(options.body)); return response('public reply'); } });
  const db = new Database(dbPath); t.after(() => db.close());
  db.prepare('DELETE FROM conversation_members WHERE conversation_id=? AND character_id=?').run(f.id,f.chars[1].id);
  const old = (await f.send({ mode:'manual',speakerIds:[f.chars[0].id],content:'old-secret-history' })).json(); await completed(f,old.jobId);
  const oldMessage = (await f.history())[0];
  const ts = new Date().toISOString();
  db.prepare('INSERT INTO conversation_members(conversation_id,character_id,joined_at) VALUES(?,?,?)').run(f.id,f.chars[1].id,ts);
  db.prepare('INSERT INTO summaries VALUES(?,?,?,?,?)').run(f.id,f.chars[1].id,'old-secret-summary',2,ts);
  await f.app.inject({ method:'POST',url:`/api/v1/characters/${f.chars[1].id}/memories`,headers:f.headers,payload:{ scope:'private',content:'private-secret-memory' } });
  await f.app.inject({ method:'POST',url:`/api/v1/characters/${f.chars[1].id}/memories`,headers:f.headers,payload:{ scope:'group',conversationId:f.id,content:'old-secret-fact',sourceMessageId:oldMessage.id } });
  const fresh = (await f.send({ mode:'manual',speakerIds:[f.chars[1].id],content:'fresh-visible-input' },'fresh')).json(); await completed(f,fresh.jobId);
  const sent = JSON.stringify(calls.at(-1).messages);
  assert.match(sent,/fresh-visible-input/);
  assert.doesNotMatch(sent,/old-secret|private-secret|persona-0/);
  for (const url of [`/api/v1/jobs/${fresh.jobId}`,`/api/v1/jobs/${fresh.jobId}/events`]) assert.equal((await f.app.inject({ method:'GET',url })).statusCode,401);
  db.prepare("UPDATE conversations SET owner_id='different-owner' WHERE id=?").run(f.id);
  assert.equal((await f.send({},'other-owner')).statusCode,404);
});

test('context budget fails closed before dispatch and a truncated paid stream is uncertain', async t => {
  let calls = 0;
  const f = await fixture(t,{ count:1,fetchImpl:async () => { calls++; return new Response('data: {"choices":[{"delta":{"content":"truncated"}}]}\n\n'); } });
  await f.app.inject({ method:'PUT',url:`/api/v1/characters/${f.chars[0].id}`,headers:f.headers,payload:{ contextLimit:1024 } });
  const large = (await f.send({ content:'x'.repeat(4000) })).json();
  assert.equal((await completed(f,large.jobId)).status,'failed');
  assert.equal(calls,0);
  const broken = (await f.send({ content:'short' },'broken')).json();
  // Earlier over-budget history is never silently discarded; isolate this
  // transport assertion in a new conversation instead.
  assert.equal((await completed(f,broken.jobId)).status,'failed');
  const other = await fixture(t,{ count:1,fetchImpl:async () => new Response('data: {"choices":[{"delta":{"content":"truncated"}}]}\n\n') });
  const interrupted = (await other.send()).json();
  const job = await completed(other,interrupted.jobId);
  assert.equal(job.status,'uncertain'); assert.equal(job.members[0].text,'truncated');
});

test('closing the app aborts a hung provider wait without replaying the request', async t => {
  let calls = 0; let release;
  const gate = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const f = await fixture(t,{ count:1,fetchImpl:async () => { calls++; await gate; return response('late'); } });
  const accepted = (await f.send()).json(); await until(() => calls === 1);
  const closed = await Promise.race([f.app.close().then(() => true),new Promise(resolve => { const timer = setTimeout(() => resolve(false),1000); timer.unref(); })]);
  assert.equal(closed,true);
  assert.ok(accepted.jobId);
});

test('cross-conversation work has a global two-job concurrency bound', async t => {
  let release; const gate = new Promise(r => { release = r; }); t.after(() => release());
  let calls = 0;
  const f = await fixture(t,{ count:1,fetchImpl:async () => { calls++; await gate; return response('bounded'); } });
  const jobs = [];
  for (let i = 0; i < 3; i++) {
    const conv = (await f.app.inject({ method:'POST',url:'/api/v1/conversations',headers:f.headers,payload:{ type:'private',characterIds:[f.chars[0].id] } })).json();
    const job = (await f.app.inject({ method:'POST',url:`/api/v1/conversations/${conv.id}/jobs`,headers:{ ...f.headers,'idempotency-key':'bounded' },payload:{ content:'hello' } })).json();
    jobs.push(job);
  }
  await until(() => calls >= 2);
  await new Promise(r => setTimeout(r,20));
  try { assert.equal(calls,2); } finally { release(); }
  for (const job of jobs) assert.equal((await completed(f,job.jobId)).status,'succeeded');
  assert.equal(calls,3);
});
