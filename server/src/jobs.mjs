import { randomBytes, createHash } from 'node:crypto';
import { decryptSecret } from './security.mjs';
import { buildMemoryPrompt } from './memories.mjs';
import { priorityMessages, effectiveGenerationParameters } from './modelPrompts.mjs';

const id = () => randomBytes(16).toString('hex');
const now = () => new Date().toISOString();
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'uncertain']);

function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  let onAbort;
  const aborted = new Promise((resolve, reject) => { onAbort = () => reject(signal.reason); signal.addEventListener('abort',onAbort,{ once:true }); });
  return Promise.race([promise,aborted]).finally(() => signal.removeEventListener('abort',onAbort));
}

function selectSpeakers(members, content, body) {
  const mode = body.mode ?? 'natural';
  if (!['natural', 'manual'].includes(mode)) throw Object.assign(new Error('invalid_mode'), { statusCode: 400 });
  let selected;
  if (mode === 'manual') {
    if (!Array.isArray(body.speakerIds) || !body.speakerIds.length || body.speakerIds.some(v => typeof v !== 'string')) throw Object.assign(new Error('invalid_speaker_ids'), { statusCode: 400 });
    selected = [...new Set(body.speakerIds)];
  } else {
    const mentions = [...content.matchAll(/(?:^|\s)@([^\s@,，。!！?？:：;；]+)/gu)].map(m => m[1]);
    if (mentions.length) {
      selected = [...new Set(mentions.map(name => {
        const matches = members.filter(m => m.id === name || m.name === name);
        if (matches.length !== 1) throw Object.assign(new Error('unknown_or_ambiguous_mention'), { statusCode: 400 });
        return matches[0].id;
      }))];
    } else {
      // No paid moderator: explicit name reference, proactive preference,
      // relationship-to-user, then stable membership order break ties.
      const score = m => (content.includes(m.name) ? 8 : 0) + (/主动|proactive|talkative/i.test(m.speakingPreferences) ? 2 : 0) + (m.userRelationship ? 1 : 0);
      selected = [...members].sort((a,b) => score(b) - score(a)).map(m => m.id);
    }
  }
  if (selected.some(characterId => !members.some(m => m.id === characterId))) throw Object.assign(new Error('speaker_not_in_conversation'), { statusCode: 403 });
  return selected.slice(0, 3);
}

// This worker is deliberately single-process; do not run two app instances on
// the same database. The persisted running marker is a paid-request fence.
export function registerJobRoutes(app, { db, masterKey, fetchImpl, getCharacter, findProfile, assertHost }) {
  if (!db.pragma('table_info(conversations)').some(c => c.name === 'owner_id')) {
    db.exec('ALTER TABLE conversations ADD COLUMN owner_id TEXT');
    db.exec('UPDATE conversations SET owner_id=(SELECT id FROM users ORDER BY rowid LIMIT 1)');
  }
  if (!db.pragma('table_info(conversation_members)').some(c => c.name === 'joined_sequence')) {
    db.exec('ALTER TABLE conversation_members ADD COLUMN joined_sequence INTEGER NOT NULL DEFAULT 1');
    db.exec(`UPDATE conversation_members SET joined_sequence=(SELECT COALESCE(MAX(m.sequence),0)+1 FROM messages m WHERE m.conversation_id=conversation_members.conversation_id AND m.created_at<=conversation_members.joined_at)`);
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS job_conversation_owner AFTER INSERT ON conversations WHEN NEW.owner_id IS NULL
    BEGIN UPDATE conversations SET owner_id=(SELECT id FROM users ORDER BY rowid LIMIT 1) WHERE id=NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS job_member_history_boundary AFTER INSERT ON conversation_members
    BEGIN UPDATE conversation_members SET joined_sequence=(SELECT COALESCE(MAX(sequence),0)+1 FROM messages WHERE conversation_id=NEW.conversation_id)
      WHERE conversation_id=NEW.conversation_id AND character_id=NEW.character_id; END;`);
  db.exec(`CREATE TABLE IF NOT EXISTS generation_jobs (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id),
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    message_id TEXT NOT NULL REFERENCES messages(id), idempotency_key TEXT NOT NULL,
    fingerprint TEXT NOT NULL, status TEXT NOT NULL, speakers_json TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE(owner_id,conversation_id,idempotency_key)
  );
  CREATE TABLE IF NOT EXISTS generation_job_members (
    job_id TEXT NOT NULL REFERENCES generation_jobs(id), character_id TEXT NOT NULL,
    position INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
    request_id TEXT, message_id TEXT, text TEXT NOT NULL DEFAULT '',
    usage_json TEXT NOT NULL DEFAULT '{}', error TEXT,
    PRIMARY KEY(job_id,character_id)
  );`);
  if (!db.pragma('table_info(generation_job_members)').some(column=>column.name==='generation_json')) db.exec("ALTER TABLE generation_job_members ADD COLUMN generation_json TEXT NOT NULL DEFAULT '{}'");
  db.exec(`CREATE TABLE IF NOT EXISTS generation_job_events (
    job_id TEXT NOT NULL REFERENCES generation_jobs(id), cursor INTEGER NOT NULL,
    data_json TEXT NOT NULL, PRIMARY KEY(job_id,cursor)
  );`);
  const workers = new Map();
  const conversations = new Map();
  const controllers = new Map();
  const viewers = new Set();
  let activeJobs = 0;
  const capacityWaiters = [];
  const acquire = async () => {
    if (activeJobs >= 2) await new Promise(resolve => capacityWaiters.push(resolve));
    else activeJobs++;
  };
  const release = () => { const next = capacityWaiters.shift(); if (next) next(); else activeJobs--; };
  let closing = false;
  const find = jobId => db.prepare('SELECT * FROM generation_jobs WHERE id=?').get(jobId);
  const allowed = (job, request) => job && job.owner_id === request.user.user_id && db.prepare('SELECT id FROM conversations WHERE id=? AND owner_id=?').get(job.conversation_id,request.user.user_id);
  const memberRows = jobId => db.prepare('SELECT * FROM generation_job_members WHERE job_id=? ORDER BY position').all(jobId);
  const serialize = j => ({ jobId: j.id, conversationId: j.conversation_id, messageId: j.message_id, status: j.status, selectedCharacterIds: JSON.parse(j.speakers_json), createdAt: j.created_at, updatedAt: j.updated_at, members: memberRows(j.id).map(m => ({ characterId:m.character_id, status:m.status, messageId:m.message_id, text:m.text, usage:JSON.parse(m.usage_json), error:m.error })) });
  const emit = (jobId, event) => {
    const cursor = db.prepare('SELECT COALESCE(MAX(cursor),0)+1 AS n FROM generation_job_events WHERE job_id=?').get(jobId).n;
    db.prepare('INSERT INTO generation_job_events VALUES(?,?,?)').run(jobId,cursor,JSON.stringify({ ...event, cursor }));
  };
  const update = (jobId, status) => {
    db.prepare('UPDATE generation_jobs SET status=?,updated_at=? WHERE id=?').run(status, now(), jobId);
    emit(jobId, { type:`job.${status}` });
  };
  const nextSequence = conversationId => db.prepare('SELECT COALESCE(MAX(sequence),0)+1 AS n FROM messages WHERE conversation_id=?').get(conversationId).n;
  async function run(jobId) {
    const job = find(jobId);
    if (!job || terminal.has(job.status) || closing) return;
    const controller = new AbortController();
    controllers.set(jobId,controller);
    update(jobId, 'running');
    for (const characterId of JSON.parse(job.speakers_json)) {
      if (memberRows(jobId).find(m => m.character_id === characterId)?.status !== 'queued') continue;
      let text = ''; let usage = {}; let requestId; let rejected = false;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]);
      let reader;
      try {
      const character = getCharacter(characterId);
      const membership = db.prepare('SELECT * FROM conversation_members WHERE conversation_id=? AND character_id=?').get(job.conversation_id,characterId);
      if (!membership) throw new Error('membership_revoked');
      const profile = findProfile(character.llmProfileId);
      await abortable(assertHost(profile.base_url),signal);
      if (memberRows(jobId).find(m => m.character_id === characterId)?.status !== 'queued') continue;
      if (!db.prepare('SELECT 1 FROM conversation_members WHERE conversation_id=? AND character_id=? AND joined_sequence=?').get(job.conversation_id,characterId,membership.joined_sequence)) throw new Error('membership_revoked');
      const history = db.prepare(`SELECT m.*,c.name AS character_name FROM messages m LEFT JOIN characters c ON c.id=m.character_id
        WHERE m.conversation_id=? AND m.sequence>=? AND (m.sequence<=(SELECT sequence FROM messages WHERE id=?) OR m.id IN (
          SELECT gm.message_id FROM generation_job_members gm JOIN generation_jobs gj ON gj.id=gm.job_id
          WHERE gj.conversation_id=? AND gj.rowid<=(SELECT rowid FROM generation_jobs WHERE id=?)
        )) ORDER BY m.sequence`).all(job.conversation_id,membership.joined_sequence,job.message_id,job.conversation_id,jobId);
      let memories = buildMemoryPrompt(db, character, job.conversation_id);
      if (membership.joined_sequence > 1 && character.memoryEnabled) {
        const facts = db.prepare(`SELECT mm.content FROM memories mm LEFT JOIN messages src ON src.id=mm.source_message_id
          WHERE mm.character_id=? AND mm.deleted_at IS NULL AND (mm.scope='shared' OR
          (mm.scope='group' AND mm.conversation_id=? AND mm.created_at>=? AND (mm.source_message_id IS NULL OR (src.conversation_id=? AND src.sequence>=?))))
          ORDER BY mm.pinned DESC,mm.created_at,mm.id`).all(characterId,job.conversation_id,membership.joined_at,job.conversation_id,membership.joined_sequence);
        memories = facts.map(m => m.content).join('\n').slice(0,Math.min(6000,Math.floor(character.contextLimit*0.4)));
      }
      const summary = membership.joined_sequence <= 1 ? db.prepare('SELECT summary FROM summaries WHERE conversation_id=? AND character_id=?').get(job.conversation_id,characterId)?.summary : '';
      const messages = [...priorityMessages(db, profile.id, character.effectiveModel), { role: 'system', content: [`You are ${character.name}.`, character.description, character.systemPrompt, character.speakingPreferences, character.userRelationship, character.location ? `Location: ${character.location} (${character.timezone})` : '', character.appearance, memories, summary ? `Continuity summary:\n${summary}` : ''].filter(Boolean).join('\n\n') }, ...history.map(m => ({ role: m.role, content: m.character_name ? `${m.character_name}: ${m.content}` : m.content }))];
      const acceptedGeneration = JSON.parse(memberRows(jobId).find(m=>m.character_id===characterId)?.generation_json ?? '{}');
      const outputLimit = acceptedGeneration.max_tokens ?? Math.min(2048,Math.floor(character.contextLimit*0.15));
      acceptedGeneration.max_tokens=outputLimit;
      const estimate = messages.reduce((sum,m) => sum + 4 + Math.ceil(m.content.length/2),0);
      if (estimate + outputLimit + Math.ceil(character.contextLimit*0.05) > character.contextLimit) throw new Error('context_budget_exceeded');
      requestId = id();
      db.prepare('INSERT INTO provider_requests(id,character_id,profile_id,conversation_id,model,category,status,started_at) VALUES(?,?,?,?,?,?,?,?)').run(requestId,characterId,profile.id,job.conversation_id,character.effectiveModel,'chat','running',now());
      db.prepare("UPDATE generation_job_members SET status='running',request_id=? WHERE job_id=? AND character_id=?").run(requestId,jobId,characterId);
      emit(jobId, { type:'member.running', characterId });
      const response = await abortable(fetchImpl(`${profile.base_url}/chat/completions`, { method: 'POST', redirect: 'error', signal, headers: { authorization: 'Bearer ' + decryptSecret(profile.encrypted_api_key, masterKey), 'content-type': 'application/json' }, body: JSON.stringify({ model: character.effectiveModel, messages, stream: true, stream_options: { include_usage: true }, ...acceptedGeneration }) }),signal);
      if (!response.ok) { rejected = true; throw new Error('provider_error'); }
      if (!response.body) throw new Error('provider_error');
      let pending = ''; let finished = false; let chunks = 0;
      reader = response.body.getReader(); const decoder = new TextDecoder();
      const line = value => {
        if (!value.startsWith('data:')) return;
        const raw = value.slice(5).trim(); if (!raw) return;
        if (raw === '[DONE]') { finished = true; return; }
        const data = JSON.parse(raw);
        if (data.choices?.some(c => c.finish_reason)) finished = true;
        if (data.usage) usage = { promptTokens: data.usage.prompt_tokens ?? null, completionTokens: data.usage.completion_tokens ?? null, totalTokens: data.usage.total_tokens ?? null };
        for (const choice of data.choices ?? []) if (typeof choice.delta?.content === 'string' && choice.delta.content) {
          if (text.length + choice.delta.content.length > 131072 || ++chunks > 16384) throw new Error('output_limit_exceeded');
          text += choice.delta.content;
          db.prepare('UPDATE generation_job_members SET text=?,usage_json=? WHERE job_id=? AND character_id=?').run(text,JSON.stringify(usage),jobId,characterId);
          emit(jobId, { type:'delta', characterId, text:choice.delta.content });
        }
      };
      while (true) {
        const { value, done } = await abortable(reader.read(),signal); pending += decoder.decode(value ?? new Uint8Array(), { stream: !done });
        if (pending.length > 262144) throw new Error('stream_frame_too_large');
        const lines = pending.split(/\r?\n/); pending = lines.pop() ?? ''; for (const value of lines) line(value);
        if (done) break;
      }
      if (pending) line(pending);
      if (!finished) throw new Error('stream_interrupted');
      if (!text) throw new Error('empty_response');
      const messageId = id();
      db.transaction(() => {
        db.prepare('INSERT INTO messages(id,conversation_id,sequence,role,character_id,content,created_at,usage_json) VALUES(?,?,?,?,?,?,?,?)').run(messageId, job.conversation_id, nextSequence(job.conversation_id), 'assistant', character.id, text, now(), JSON.stringify(usage));
        db.prepare("UPDATE generation_job_members SET status='succeeded',message_id=?,usage_json=? WHERE job_id=? AND character_id=?").run(messageId,JSON.stringify(usage),jobId,characterId);
        db.prepare('UPDATE provider_requests SET status=?,prompt_tokens=?,completion_tokens=?,total_tokens=?,finished_at=? WHERE id=?').run('succeeded',usage.promptTokens ?? null,usage.completionTokens ?? null,usage.totalTokens ?? null,now(),requestId);
        db.prepare('UPDATE conversations SET updated_at=? WHERE id=?').run(now(),job.conversation_id);
        emit(jobId, { type:'member.succeeded', characterId, messageId, usage });
      })();
      } catch (error) {
        // Deliberately expose only backend-owned error codes, never provider
        // bodies/URLs or credentials embedded in an exception.
        const status = controller.signal.reason?.message === 'stopped' ? 'cancelled' : requestId && !rejected ? 'uncertain' : 'failed';
        const errorCode = status === 'cancelled' ? 'stopped' : ['context_budget_exceeded','membership_revoked','output_limit_exceeded'].includes(error.message) ? error.message : status === 'uncertain' ? 'provider_outcome_unknown' : 'provider_error';
        db.transaction(() => {
          let messageId = null;
          if (text) {
            messageId = id();
            db.prepare('INSERT INTO messages(id,conversation_id,sequence,role,character_id,content,created_at,usage_json) VALUES(?,?,?,?,?,?,?,?)').run(messageId,job.conversation_id,nextSequence(job.conversation_id),'assistant',characterId,text,now(),JSON.stringify(usage));
          }
          db.prepare('UPDATE generation_job_members SET status=?,error=?,usage_json=?,message_id=? WHERE job_id=? AND character_id=?').run(status,errorCode,JSON.stringify(usage),messageId,jobId,characterId);
          if (requestId) db.prepare('UPDATE provider_requests SET status=?,prompt_tokens=?,completion_tokens=?,total_tokens=?,finished_at=? WHERE id=?').run(status,usage.promptTokens ?? null,usage.completionTokens ?? null,usage.totalTokens ?? null,now(),requestId);
          emit(jobId, { type:`member.${status}`, characterId, error:errorCode, messageId, usage });
        })();
      } finally {
        if (reader) reader.cancel().catch(() => {});
      }
      if (controller.signal.aborted || memberRows(jobId).some(m => m.status === 'uncertain')) { cancelPending(jobId,'interrupted'); break; }
    }
    const statuses = memberRows(jobId).map(m => m.status);
    update(jobId, statuses.includes('uncertain') ? 'uncertain' : statuses.includes('cancelled') ? 'cancelled' : statuses.includes('failed') ? 'failed' : 'succeeded');
    controllers.delete(jobId);
  }
  const schedule = jobId => {
    if (closing) return;
    const conversationId = find(jobId).conversation_id;
    const previous = conversations.get(conversationId) ?? Promise.resolve();
    const promise = previous.catch(() => {}).then(() => new Promise(resolve => setImmediate(resolve))).then(async () => {
      await acquire();
      try { await run(jobId); } finally { release(); }
    }).finally(() => {
      workers.delete(jobId);
      if (conversations.get(conversationId) === promise) conversations.delete(conversationId);
    });
    workers.set(jobId, promise);
    conversations.set(conversationId, promise);
  };
  const cancelPending = (jobId, reason = 'superseded') => {
    for (const member of memberRows(jobId).filter(m => m.status === 'queued')) {
      db.prepare("UPDATE generation_job_members SET status='cancelled',error=? WHERE job_id=? AND character_id=?").run(reason,jobId,member.character_id);
      emit(jobId, { type:'member.cancelled', characterId:member.character_id, error:reason });
    }
    if (find(jobId).status === 'queued') update(jobId, 'cancelled');
  };
  // No lease stealing or automatic paid retry: a process that disappeared
  // after writing the dispatch fence may already have incurred provider cost.
  for (const job of db.prepare("SELECT * FROM generation_jobs WHERE status IN ('queued','running') ORDER BY rowid").all()) {
    const interrupted = memberRows(job.id).filter(m => m.status === 'running' || m.status === 'uncertain');
    if (!interrupted.length) continue;
    db.transaction(() => {
      for (const member of interrupted) {
        let messageId = member.message_id;
        if (member.text && !messageId) {
          messageId = id();
          db.prepare('INSERT INTO messages(id,conversation_id,sequence,role,character_id,content,created_at,usage_json) VALUES(?,?,?,?,?,?,?,?)').run(messageId,job.conversation_id,nextSequence(job.conversation_id),'assistant',member.character_id,member.text,now(),member.usage_json);
        }
        db.prepare("UPDATE generation_job_members SET status='uncertain',error='process_interrupted',message_id=? WHERE job_id=? AND character_id=?").run(messageId,job.id,member.character_id);
        if (member.request_id) db.prepare("UPDATE provider_requests SET status='uncertain',finished_at=? WHERE id=?").run(now(),member.request_id);
        emit(job.id, { type:'member.uncertain',characterId:member.character_id,error:'process_interrupted',messageId });
      }
      cancelPending(job.id,'process_interrupted');
      update(job.id,'uncertain');
    })();
  }
  app.addHook('preClose', async () => {
    closing = true;
    for (const close of viewers) close();
    for (const controller of controllers.values()) controller.abort(new Error('shutdown'));
  });
  app.addHook('onClose', async () => { await Promise.allSettled([...workers.values()]); });
  app.post('/api/v1/conversations/:id/jobs', async (request, reply) => {
    const conversation = db.prepare('SELECT * FROM conversations WHERE id=? AND owner_id=?').get(request.params.id,request.user.user_id);
    if (!conversation) return reply.code(404).send({ error: 'conversation_not_found' });
    const body = request.body ?? {}; const content = typeof body.content === 'string' ? body.content.trim() : '';
    const key = request.headers['idempotency-key'] ?? body.clientMessageId;
    if (!content || content.length > 30000 || typeof key !== 'string' || !key.trim() || key.length > 200) return reply.code(400).send({ error: 'invalid_message_or_idempotency_key' });
    const fingerprint = createHash('sha256').update(JSON.stringify({ content, mode: body.mode ?? 'natural', speakerIds: body.speakerIds ?? [] })).digest('hex');
    const existing = db.prepare('SELECT * FROM generation_jobs WHERE owner_id=? AND conversation_id=? AND idempotency_key=?').get(request.user.user_id, conversation.id, key);
    if (existing) return existing.fingerprint === fingerprint ? reply.code(202).send(serialize(existing)) : reply.code(409).send({ error: 'idempotency_conflict' });
    const members = db.prepare('SELECT character_id FROM conversation_members WHERE conversation_id=? ORDER BY joined_at,rowid').all(conversation.id).map(m => getCharacter(m.character_id));
    if (!members.length) return reply.code(409).send({ error: 'no_members' });
    let speakers;
    try { speakers = selectSpeakers(members, content, body); }
    catch (error) { return reply.code(error.statusCode ?? 400).send({ error: error.message }); }
    const jobId = id(); const messageId = id(); const timestamp = now();
    db.transaction(() => {
      for (const old of db.prepare("SELECT id FROM generation_jobs WHERE conversation_id=? AND status IN ('queued','running')").all(conversation.id)) cancelPending(old.id);
      db.prepare('INSERT INTO messages(id,conversation_id,sequence,role,content,created_at) VALUES(?,?,?,?,?,?)').run(messageId, conversation.id, nextSequence(conversation.id), 'user', content, timestamp);
      db.prepare('INSERT INTO generation_jobs VALUES(?,?,?,?,?,?,?,?,?,?)').run(jobId, request.user.user_id, conversation.id, messageId, key, fingerprint, 'queued', JSON.stringify(speakers), timestamp, timestamp);
      const acceptedSettings = new Map(members.map(character=>[character.id,effectiveGenerationParameters(db,character.llmProfileId,character.effectiveModel,character.generation)]));
      speakers.forEach((characterId,position) => db.prepare('INSERT INTO generation_job_members(job_id,character_id,position,generation_json) VALUES(?,?,?,?)').run(jobId,characterId,position,JSON.stringify(acceptedSettings.get(characterId) ?? {})));
      emit(jobId, { type:'job.queued' });
    })();
    schedule(jobId);
    return reply.code(202).send(serialize(find(jobId)));
  });
  app.get('/api/v1/jobs/:jobId', async (request, reply) => {
    const job = find(request.params.jobId);
    if (!allowed(job,request)) return reply.code(404).send({ error: 'job_not_found' });
    return serialize(job);
  });
  app.post('/api/v1/jobs/:jobId/stop', async (request, reply) => {
    const job = find(request.params.jobId);
    if (!allowed(job,request)) return reply.code(404).send({ error:'job_not_found' });
    if (!terminal.has(job.status)) {
      cancelPending(job.id,'stopped');
      controllers.get(job.id)?.abort(new Error('stopped'));
    }
    return serialize(find(job.id));
  });
  app.get('/api/v1/jobs/:jobId/events', async (request, reply) => {
    const job = find(request.params.jobId);
    if (!allowed(job,request)) return reply.code(404).send({ error:'job_not_found' });
    const after = Number(request.query.after ?? request.headers['last-event-id'] ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) return reply.code(400).send({ error:'invalid_cursor' });
    if (request.headers.accept?.includes('text/event-stream') || request.query.stream === 'true') {
      reply.hijack();
      reply.raw.writeHead(200, { 'content-type':'text/event-stream; charset=utf-8', 'cache-control':'no-cache, no-transform', connection:'keep-alive', 'x-accel-buffering':'no' });
      let cursor = after; let timer; let heartbeat; let closed = false;
      const close = () => { cleanup(); reply.raw.end(); };
      const cleanup = () => { closed = true; clearInterval(timer); clearInterval(heartbeat); viewers.delete(close); };
      viewers.add(close);
      const flush = () => {
        if (closed || reply.raw.destroyed) { cleanup(); return; }
        const events = db.prepare('SELECT data_json FROM generation_job_events WHERE job_id=? AND cursor>? ORDER BY cursor LIMIT 500').all(job.id,cursor);
        for (const row of events) {
          const event = JSON.parse(row.data_json); cursor = event.cursor;
          // A slow or disconnected viewer is discarded, not allowed to
          // backpressure the provider worker. The durable cursor is replayable.
          if (!reply.raw.write(`id: ${cursor}\nevent: ${event.type}\ndata: ${row.data_json}\n\n`)) {
            cleanup(); reply.raw.end(); return;
          }
        }
        if (events.length < 500 && terminal.has(find(job.id).status)) { cleanup(); reply.raw.end(); }
      };
      reply.raw.on('close',cleanup);
      timer = setInterval(flush,50); timer.unref();
      heartbeat = setInterval(() => { if (!closed) reply.raw.write(': heartbeat\n\n'); },15000); heartbeat.unref();
      flush();
      return;
    }
    const items = db.prepare('SELECT data_json FROM generation_job_events WHERE job_id=? AND cursor>? ORDER BY cursor LIMIT 500').all(job.id,after).map(e => JSON.parse(e.data_json));
    return { items, nextCursor:items.at(-1)?.cursor ?? after, status:job.status };
  });
  app.addHook('onReady', async () => {
    for (const job of db.prepare("SELECT id FROM generation_jobs WHERE status IN ('queued','running') ORDER BY rowid").all()) schedule(job.id);
  });
}
