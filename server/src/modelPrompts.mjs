// Additive, profile/model-scoped settings. Prompts are never stored in history.
import { readFileSync } from 'node:fs';

const builtinTemplates = [
  { id:'warm-listener', name:'Warm listener', description:'A considerate conversational voice.', modelPatterns:[], family:'conversation', category:'chat', specificity:'universal', sourceLicense:'Original generic template', content:'Use a warm, attentive conversational style. Respond naturally, acknowledge the other person’s meaning, and ask a focused follow-up when useful. Preserve the character’s established identity and boundaries.' },
  { id:'curious-storyteller', name:'Curious storyteller', description:'Expressive, curious dialogue for fictional conversation.', modelPatterns:[], family:'conversation', category:'chat', specificity:'universal', sourceLicense:'Original generic template', content:'Speak with lively curiosity and clear, expressive language. In fictional conversation, build on details already established and keep the exchange collaborative. Preserve the character’s established identity and boundaries.' },
];
const EMPTY_LIBRARY = { templates: [], sourceRepo: '', sourceCommit: '', sourceLicense: '', importedAt: '' };
function loadJson(url, fallback) {
  try { return JSON.parse(readFileSync(url, 'utf8')); } catch { return fallback; }
}
function loadLibrary() {
  const data = loadJson(new URL('./promptLibrary.json', import.meta.url), null);
  return data && Array.isArray(data.templates) ? data : EMPTY_LIBRARY;
}
const library = loadLibrary();
// Chat-only derivations: upstream entries stay verbatim in promptLibrary.json; the
// variants file holds the trimmed (persona + content policy + refusal + voice) body
// that a chat-only product actually injects. `excluded` marks coding-agent docs with
// no usable chat text at all — they stay in the library but are not offered.
const chatVariants = loadJson(new URL('./promptChatVariants.json', import.meta.url), { variants: {}, excluded: [] });
const stylePresets = loadJson(new URL('./promptStylePresets.json', import.meta.url), { presets: [] });
const variants = chatVariants.variants ?? {};
const excludedIds = new Set((chatVariants.excluded ?? []).map(item => item?.id).filter(Boolean));
const presets = (Array.isArray(stylePresets.presets) ? stylePresets.presets : [])
  .filter(item => item && typeof item.id === 'string' && typeof item.content === 'string' && item.content.length > 0)
  .map(item => ({ ...item, sourceLicense: item.sourceLicense || 'Original template' }));
const templates = [
  ...builtinTemplates,
  ...presets,
  ...library.templates
    .filter(item => item && typeof item.id === 'string' && typeof item.content === 'string' && item.content.length > 0 && !excludedIds.has(item.id))
    .map(item => {
      const base = {
        ...item,
        sourceLicense: item.sourceLicense || item.source?.license || library.sourceLicense || 'Imported collection',
      };
      const variant = variants[item.id];
      if (!variant?.chatContent) return base;
      return {
        ...base,
        content: variant.chatContent,
        chatTrimmed: true,
        originalChars: variant.originalChars,
        chatChars: variant.chatChars,
        description: `${base.description ?? ''} · 已精简为纯聊天版（移除工具调用与代理规范）`,
      };
    }),
];

function globToRegExp(pattern) {
  const escaped = String(pattern).split('*').map(part => part.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')).join('.*');
  try { return new RegExp(`^${escaped}$`, 'i'); } catch { return null; }
}

function matchLevel(entry, modelId) {
  const modelPatterns = entry.modelPatterns ?? [];
  const providerPatterns = entry.providerPatterns ?? [];
  let universal = !modelPatterns.length && !providerPatterns.length;
  const matches = patterns => patterns.some(pattern => {
    if (pattern === '*') {
      universal = true;
      return true;
    }
    const re = globToRegExp(pattern);
    return re?.test(modelId) ?? false;
  });
  if (matches(modelPatterns)) {
    if (entry.specificity === 'model') return 'model';
    if (entry.specificity === 'provider') return 'provider';
    universal = true;
  }
  if (matches(providerPatterns)) return 'provider';
  return universal ? 'universal' : null;
}

export function listPromptTemplates(modelId) {
  if (typeof modelId !== 'string') return templates.map(item => ({ ...item }));
  const model = modelId.slice(0, 512).trim();
  const order = { model: 0, provider: 1, universal: 2 };
  return templates
    .map(item => ({ ...item, matched: matchLevel(item, model) }))
    .filter(item => item.matched)
    .sort((a, b) => order[a.matched] - order[b.matched]
      || (a.category === 'chat' ? 0 : 1) - (b.category === 'chat' ? 0 : 1)
      || a.name.localeCompare(b.name));
}
const ranges = { temperature:[0,2], top_p:[0,1], max_tokens:[1,128000], frequency_penalty:[-2,2], presence_penalty:[-2,2] };
const efforts = ['providerDefault','off','minimal','low','medium','high'];
export function generationParameters(db, profileId, modelId) {
  const row=db.prepare('SELECT dialect,parameters_json FROM llm_model_generation WHERE profile_id=? AND model_id=?').get(profileId,modelId);
  if (!row) return {};
  const parameters=JSON.parse(row.parameters_json);
  if (row.dialect==='deepseek' && Object.hasOwn(parameters,'reasoning_effort')) {
    const effort=parameters.reasoning_effort; delete parameters.reasoning_effort;
    if (effort==='off') parameters.thinking={type:'disabled'};
    else if (effort==='minimal'||effort==='low') { parameters.thinking={type:'enabled'}; parameters.reasoning_effort='low'; }
    else if (effort==='medium'||effort==='high') { parameters.thinking={type:'enabled'}; parameters.reasoning_effort='high'; }
  } else if (parameters.reasoning_effort==='providerDefault') delete parameters.reasoning_effort;
  return parameters;
}
export function effectiveGenerationParameters(db, profileId, modelId, characterParameters={}) {
  return {...characterParameters,...generationParameters(db,profileId,modelId)};
}
/**
 * Wire format for a concrete model call: a per-model generation setting wins
 * over the profile default, so one profile can mix OpenAI-compatible and
 * native Gemini models.
 */
export function resolveDialect(db, profileId, modelId, profileDialect='openai-compatible') {
  const row = db.prepare('SELECT dialect FROM llm_model_generation WHERE profile_id=? AND model_id=?').get(profileId, modelId);
  return row?.dialect ?? profileDialect ?? 'openai-compatible';
}
export function registerModelPrompts(app, db, findProfile) {
  db.exec(`CREATE TABLE IF NOT EXISTS llm_model_generation (
    profile_id TEXT NOT NULL REFERENCES llm_api_profiles(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL, dialect TEXT NOT NULL, parameters_json TEXT NOT NULL,
    PRIMARY KEY(profile_id,model_id)
  ); CREATE TABLE IF NOT EXISTS llm_model_prompts (
    profile_id TEXT NOT NULL REFERENCES llm_api_profiles(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
    prompt TEXT NOT NULL DEFAULT '', PRIMARY KEY(profile_id, model_id)
  )`);
  const path = '/api/v1/llm-api-profiles/:id/model-prompts';
  app.get('/api/v1/llm-prompt-templates', async request => ({
    items: listPromptTemplates(request.query?.model),
    meta: {
      total: templates.length,
      sourceRepo: library.sourceRepo || '',
      sourceCommit: library.sourceCommit || '',
      importedAt: library.importedAt || '',
    },
  }));
  app.get('/api/v1/llm-api-profiles/:id/model-generation', async (request, reply) => {
    if (!findProfile(request.params.id)) return reply.code(404).send({error:'not_found'});
    return {items:db.prepare('SELECT model_id AS modelId,dialect,parameters_json FROM llm_model_generation WHERE profile_id=? ORDER BY model_id').all(request.params.id).map(row=>({modelId:row.modelId,dialect:row.dialect,parameters:JSON.parse(row.parameters_json)}))};
  });
  app.put('/api/v1/llm-api-profiles/:id/model-generation', async (request, reply) => {
    if (!findProfile(request.params.id)) return reply.code(404).send({error:'not_found'});
    const {modelId,dialect,parameters}=request.body??{};
    if (typeof modelId!=='string'||!modelId.trim()||modelId!==modelId.trim()||modelId.length>512||!['openai-compatible','deepseek','gemini'].includes(dialect)||!parameters||typeof parameters!=='object'||Array.isArray(parameters)) return reply.code(400).send({error:'invalid_model_generation'});
    for (const [key,value] of Object.entries(parameters)) {
      if (key==='reasoning_effort') {
        const allowed=dialect==='deepseek'||dialect==='gemini'?['providerDefault','off','minimal','low','medium','high']:efforts;
        if (!allowed.includes(value)) return reply.code(400).send({error:'invalid_model_generation',message:'Invalid reasoning_effort for dialect.'});
      } else {
        if (dialect==='gemini'&&(key==='frequency_penalty'||key==='presence_penalty')) return reply.code(400).send({error:'invalid_model_generation',message:`Gemini dialect does not support ${key}.`});
        const range=ranges[key];
        if (!range||typeof value!=='number'||!Number.isFinite(value)||value<range[0]||value>range[1]||(key==='max_tokens'&&!Number.isInteger(value))) return reply.code(400).send({error:'invalid_model_generation',message:`Invalid generation parameter: ${key}.`});
      }
    }
    db.prepare(`INSERT INTO llm_model_generation(profile_id,model_id,dialect,parameters_json) VALUES(?,?,?,?)
      ON CONFLICT(profile_id,model_id) DO UPDATE SET dialect=excluded.dialect,parameters_json=excluded.parameters_json`).run(request.params.id,modelId,dialect,JSON.stringify(parameters));
    return {modelId,dialect,parameters};
  });
  app.get(path, async (request, reply) => {
    if (!findProfile(request.params.id)) return reply.code(404).send({error:'not_found'});
    return {items:db.prepare('SELECT model_id AS modelId, enabled, prompt FROM llm_model_prompts WHERE profile_id=? ORDER BY model_id').all(request.params.id).map(row => ({...row,enabled:Boolean(row.enabled)}))};
  });
  app.put(path, async (request, reply) => {
    if (!findProfile(request.params.id)) return reply.code(404).send({error:'not_found'});
    const {modelId, enabled, prompt} = request.body ?? {};
    if (typeof modelId !== 'string' || !modelId.trim() || modelId !== modelId.trim() || modelId.length > 512 || typeof enabled !== 'boolean' || typeof prompt !== 'string' || prompt.length > 40000) {
      return reply.code(400).send({error:'invalid_model_prompt',message:'Use a model ID (1–512 characters), boolean enabled and prompt up to 40000 characters.'});
    }
    db.prepare(`INSERT INTO llm_model_prompts(profile_id,model_id,enabled,prompt) VALUES(?,?,?,?)
      ON CONFLICT(profile_id,model_id) DO UPDATE SET enabled=excluded.enabled,prompt=excluded.prompt`).run(request.params.id,modelId,enabled?1:0,prompt);
    return {modelId,enabled,prompt};
  });
}

export function priorityMessages(db, profileId, modelId) {
  const row = db.prepare('SELECT enabled,prompt FROM llm_model_prompts WHERE profile_id=? AND model_id=?').get(profileId,modelId);
  return row?.enabled && row.prompt.trim() ? [{role:'system',content:row.prompt}] : [];
}
