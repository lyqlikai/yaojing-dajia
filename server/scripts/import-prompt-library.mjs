#!/usr/bin/env node
// Import the vendor prompt-collection snapshot into a server-side template library.
// Usage: node scripts/import-prompt-library.mjs --source <dir> [--out src/promptLibrary.json]
// Content is copied verbatim; only catalog metadata (id/name/family/category/modelPatterns) is derived.
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, sep, posix } from 'node:path';

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) throw new Error(`unexpected argument: ${key}`);
    out[key.slice(2)] = argv[i + 1];
    i += 1;
  }
  if (!out.source) throw new Error('usage: import-prompt-library.mjs --source <dir> [--out <file>]');
  return out;
}

const args = parseArgs(process.argv);
const SOURCE = args.source;
const HERE = new URL('.', import.meta.url).pathname;
const OUT = args.out ? args.out : join(HERE, '..', 'src', 'promptLibrary.json');

// Known provider directories in the upstream collection.
const PROVIDERS = [
  ['anthropic', 'Anthropic', ['claude*', '*claude*', '*opus*', '*sonnet*', '*haiku*']],
  ['openai', 'OpenAI', ['gpt*', '*gpt*', 'chatgpt*', 'o1*', 'o3*', 'o4*', 'codex*', '*gpt-oss*']],
  ['google', 'Google', ['gemini*', '*gemini*', 'gemma*', '*gemma*', 'aistudio*']],
  ['deepseek', 'DeepSeek', ['deepseek*', '*deepseek*']],
  ['xai', 'xAI', ['grok*', '*grok*']],
  ['alibaba', 'Alibaba', ['qwen*', '*qwen*', 'qwq*', '*qwq*']],
  ['zhipu', 'Zhipu AI', ['glm*', '*glm*', 'chatglm*', 'z-ai*', 'zcode*', 'zhipu*']],
  ['moonshot', 'Moonshot AI', ['kimi*', '*kimi*', 'moonshot*']],
  ['xiaomi', 'Xiaomi', ['mimo*', '*mimo*']],
  ['stepfun', 'StepFun', ['step*', '*step*']],
  ['meituan', 'Meituan', ['longcat*', '*longcat*']],
  ['meta', 'Meta', ['muse*', '*muse*', 'llama*', '*llama*']],
  ['mistral', 'Mistral', ['mistral*', '*mistral*', 'magistral*', '*magistral*']],
  ['minimax', 'MiniMax', ['minimax*', '*minimax*', 'abab*']],
];
const PROVIDER_DIRS = new Map(PROVIDERS.map(([family, , patterns]) => [family, patterns]));
const FAMILY_LABEL = Object.fromEntries(PROVIDERS.map(([family, dir]) => [family, dir]));

// Filename keywords -> explicit model globs. Checked before the provider fallback.
const MODEL_KEYS = [
  ['gpt-oss', ['*gpt-oss*']],
  ['gpt-5.2', ['gpt-5.2*', '*gpt-5.2*']],
  ['gpt-4.1', ['gpt-4.1*', '*gpt-4.1*']],
  ['gpt-4o', ['gpt-4o*', '*gpt-4o*']],
  ['chatgpt', ['chatgpt*', 'gpt-*']],
  ['o3-mini', ['o3-mini*', 'o3*']],
  ['opus', ['*opus*']],
  ['sonnet', ['*sonnet*']],
  ['haiku', ['*haiku*']],
  ['gemini', ['*gemini*']],
  ['gemma', ['*gemma*']],
  ['deepseek', ['deepseek*', '*deepseek*']],
  ['grok', ['*grok*']],
  ['kimi', ['kimi*', '*kimi*']],
  ['glm-5', ['glm-5*', '*glm-5*']],
  ['glm', ['glm*', '*glm*']],
  ['qwen', ['qwen*', '*qwen*']],
  ['mimo', ['mimo*', '*mimo*']],
  ['step-5', ['step-5*', '*step-5*']],
  ['step', ['step*']],
  ['longcat', ['longcat*', '*longcat*']],
  ['muse', ['muse*', '*muse*']],
  ['nemotron', ['nemotron*', '*nemotron*']],
  ['minimax', ['minimax*', '*minimax*']],
  ['mistral', ['mistral*', '*mistral*']],
  ['bigpickle', ['*bigpickle*']],
  ['spacebunny', ['*spacebunny*']],
  ['codex', ['codex*']],
  ['zcode', ['zcode*', '*zcode*']],
  ['aistudio', ['*aistudio*']],
];

const slug = value => String(value)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) { out.push(...walk(full, base)); continue; }
    if (!entry.isFile()) continue;
    const rel = relative(base, full).split(sep).join(posix.sep);
    if (/^README(\.md)?$/i.test(rel)) continue;
    if (!/\.(md|txt)$/i.test(rel)) continue;          // skip modelfile YAML / images
    out.push({ rel, full });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function detectSourceMeta(dir) {
  const files = walk(dir);
  const commit = args.commit || (() => {
    const head = join(dir, '.git', 'HEAD');
    if (!existsSync(head)) return '';
    const raw = readFileSync(head, 'utf8').trim();
    if (!raw.startsWith('ref:')) return raw.slice(0, 40);
    const refName = raw.slice(4).trim();
    const refPath = join(dir, '.git', refName);
    if (existsSync(refPath)) return readFileSync(refPath, 'utf8').trim();
    const packed = join(dir, '.git', 'packed-refs');
    if (existsSync(packed)) {
      for (const line of readFileSync(packed, 'utf8').split('\n')) {
        const [hash, name] = line.trim().split(' ');
        if (name === refName) return hash;
      }
    }
    return '';
  })();
  return { files, commit };
}

// Author-owned directories that are not model vendors.
const COMMUNITY_DIRS = new Set(['raghavraut', 'darkyharry', 'modemnakata', 'stealth-models', '0x8d-jailbreaks']);
const COMMUNITY_LABEL = {
  'raghavraut': '社区投稿 · raghavraut',
  'darkyharry': '社区投稿 · DarkyHArry',
  'modemnakata': '社区投稿 · modemnakata',
  'stealth models': '隐匿模型 · OpenCode Zen',
  '0x8d jailbreaks': '0x8D 合集（多模型通用）',
};
const ACRONYMS = {
  glm: 'GLM', gpt: 'GPT', qwen: 'Qwen', deepseek: 'DeepSeek', kimi: 'Kimi', mimo: 'MiMo',
  grok: 'Grok', claude: 'Claude', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', gemini: 'Gemini',
  gemma: 'Gemma', muse: 'Muse', oss: 'OSS', agent: 'Agent', agents: 'Agents', spark: 'Spark', nemotron: 'Nemotron', mistral: 'Mistral',
  magistral: 'Magistral', longcat: 'LongCat', spacebunny: 'SpaceBunny', bigpickle: 'BigPickle',
  chatgpt: 'ChatGPT', codex: 'Codex', zcode: 'ZCode', step: 'Step', beam: 'Beam', crouton: 'Crouton',
  alpha: 'Alpha', neon: 'Neon', argon: 'Argon', carbon: 'Carbon', hydrogen: 'Hydrogen', ember: 'Ember',
  wonder: 'Wonder', unified: 'Unified', free: 'Free', tier: 'Tier', standard: 'Standard', build: 'Build',
  config: 'Config', preferences: 'Preferences', master: 'Master', jaibreak: 'Jailbreak', jailbreak: 'Jailbreak',
  ultra: 'Ultra', large: 'Large', small: 'Small', preview: 'Preview', duck: 'Duck', ai: 'AI', and: 'and',
  hy: 'Hy', o3: 'o3', o1: 'o1',
};

function prettyName(fileBase) {
  const PREFIX = /^(deepseek|qwen|kimi|glm|gpt|claude|gemini|gemma|mimo|grok|muse|mistral|magistral|longcat|nemotron|hy|step|spacebunny|chatgpt|codex|zcode)(?=[vVkK.\d])/;
  const words = [];
  for (let raw of fileBase.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9.]+/).filter(Boolean)) {
    const hit = raw.toLowerCase().match(PREFIX);
    if (hit && raw.length > hit[0].length) { words.push(hit[0]); raw = raw.slice(hit[0].length); }
    for (const part of raw.replace(/([A-Za-z]{3,})(\d)/g, '$1 $2').replace(/(\d)([A-Za-z]{2,})/g, '$1 $2').split(' ')) {
      if (part) words.push(part);
    }
  }
  return words.map(word => {
    const key = word.toLowerCase().replace(/\.$/, '');
    if (ACRONYMS[key]) return ACRONYMS[key];
    if (/^\d+[a-z]$/i.test(word)) return word.toUpperCase();
    if (/^v\d/i.test(word)) return word.replace(/^v/, 'V');
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join(' ');
}

const AGENT_HINT = /(agents\.md|workspace|modelfile|coding|agent|cli|harness|policy|specification|profile)/i;
const TOOLING_HINT = /(tool[_ -]?call|function[_ -]?calling|bash|sandbox|filesystem|terminal|repository)/i;

function classify(name, content) {
  const text = `${name}\n${content.slice(0, 4000)}`;
  if (/(AGENTS\.md|modelfile|workspace policy|operating specification|coding agent)/i.test(text)) return 'agent';
  if (AGENT_HINT.test(name) && TOOLING_HINT.test(text)) return 'agent';
  return 'chat';
}

function titleCase(value) {
  return value.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase()).trim();
}

function buildEntry({ rel, full }, meta) {
  const segments = rel.split(posix.sep);
  const dirName = segments.length > 1 ? segments[0] : '';
  const fileBase = segments.at(-1).replace(/\.(md|txt)$/i, '');
  const content = readFileSync(full, 'utf8');
  if (content.trim().length < 200) return null;                 // empty or withdrawn stub
  if (/withdrawn|security quarantine/i.test(content.slice(0, 400))) return null;
  const lowerRel = rel.toLowerCase();
  const provider = PROVIDERS.find(([family]) => slug(dirName) === family);
  const keyHit = MODEL_KEYS.find(([keyword]) => lowerRel.includes(keyword));
  const modelPatterns = [];
  const providerPatterns = [];
  const push = (target, list) => { for (const p of list) if (!target.includes(p)) target.push(p); };
  if (keyHit) push(modelPatterns, keyHit[1]);
  else if (provider) push(modelPatterns, provider[2]);
  else push(modelPatterns, ['*']);
  if (provider && keyHit) push(providerPatterns, PROVIDER_DIRS.get(provider[0]));
  const dirSlug = slug(dirName);
  const community = COMMUNITY_DIRS.has(dirSlug);
  const family = provider ? FAMILY_LABEL[provider[0]]
    : (community ? (COMMUNITY_LABEL[dirSlug] || titleCase(dirName))
      : (dirName ? titleCase(dirName) : 'General'));
  const specificity = keyHit ? 'model' : (provider ? 'provider' : 'universal');
  const category = classify(lowerRel, content);
  const id = slug([...segments.slice(0, -1), fileBase].join('-'));
  const name = `${prettyName(fileBase)} · ${family}`;
  const description = [
    family,
    category === 'agent' ? '代理/工作流向（含工具与代码规范，聊天场景可只用其中人设段落）' : '对话向（角色与文风约束，适合纯聊天）',
    `原文收录自 ${posix.join('…', dirName || '', segments.at(-1))}`,
    `约 ${Math.round(content.length / 100) / 10}k 字符`,
  ].filter(Boolean).join(' · ');
  return {
    id,
    name,
    description,
    family,
    category,
    modelPatterns: [...new Set(modelPatterns)],
    providerPatterns: [...new Set(providerPatterns)],
    specificity,
    content,
    source: {
      repo: meta.repo,
      commit: meta.commit,
      path: rel,
      license: meta.license,
      mode: 'verbatim',
      contentSha256: createHash('sha256').update(content, 'utf8').digest('hex'),
    },
  };
}

const { files, commit } = detectSourceMeta(SOURCE);
if (!/^[a-f0-9]{40}$/i.test(commit)) throw new Error('A full source commit is required; use --commit <40-character SHA> for snapshots without .git.');
const meta = {
  repo: 'https://github.com/tgai521/jailbreaks',
  commit,
  license: '上游仓库声明仅供研究与教育用途，禁止用于违法或违反平台条款的场景；本库按原样收录，不改动正文。',
};
const raw = files.map(file => {
  try { return buildEntry(file, meta); }
  catch (error) { console.warn(`skip ${file.rel}: ${error.message}`); return null; }
}).filter(Boolean);

// Upstream ships copies differing only in surrounding whitespace/line endings.
// Use normalized text only as a deduplication key. Keep the chosen source's
// complete original bytes and original SHA-256 in the published entry.
const byHash = new Map();
for (const entry of raw) {
  const hash = createHash('sha256').update(entry.content.replace(/\r\n/g, '\n').trim(), 'utf8').digest('hex');
  const existing = byHash.get(hash);
  if (!existing) { byHash.set(hash, entry); continue; }
  existing.modelPatterns = [...new Set([...existing.modelPatterns, ...entry.modelPatterns])].sort();
  existing.providerPatterns = [...new Set([...(existing.providerPatterns || []), ...(entry.providerPatterns || [])])].sort();
  existing.aliases = [...new Set([...(existing.aliases || []), entry.source.path.split('/').pop().replace(/\.(md|txt)$/i, '')])];
  if (entry.category === 'chat') existing.category = 'chat';
  const rank = { model: 3, provider: 2, universal: 1 };
  if (rank[entry.specificity] > rank[existing.specificity]) existing.specificity = entry.specificity;
}
const entries = [...byHash.values()];
for (const entry of entries) {
  if (entry.specificity !== 'universal') entry.modelPatterns = entry.modelPatterns.filter(p => p !== '*');
  if (!entry.modelPatterns.length) entry.specificity = 'universal';
}
for (const entry of entries) {
  if (entry.aliases && entry.aliases.length) {
    entry.description += ` · 同文别名：${entry.aliases.join(' / ')}`;
  }
}

const RANK = { model: 3, provider: 2, universal: 1 };
entries.sort((a, b) => {
  if (a.category !== b.category) return a.category === 'chat' ? -1 : 1;
  if (RANK[a.specificity] !== RANK[b.specificity]) return RANK[b.specificity] - RANK[a.specificity];
  return a.name.localeCompare(b.name);
});

const library = {
  schema: 1,
  importedAt: new Date().toISOString().slice(0, 10),
  sourceRepo: meta.repo,
  sourceCommit: meta.commit,
  sourceLicense: meta.license,
  note: '正文原样收录，未改写；modelPatterns 仅用于「按模型名推荐匹配」，不代表上游模型的实际表现。',
  templates: entries,
};
writeFileSync(OUT, `${JSON.stringify(library, null, 2)}\n`);
const stats = {
  out: OUT,
  entries: entries.length,
  chat: entries.filter(e => e.category === 'chat').length,
  agent: entries.filter(e => e.category === 'agent').length,
  bytes: statSync(OUT).size,
  universal: entries.filter(e => e.modelPatterns.includes('*')).length,
};
console.log(JSON.stringify(stats, null, 2));
console.log('families:', [...new Set(entries.map(e => e.family))].join(', '));
for (const e of entries.slice(0, 6)) console.log(' ·', e.id, '|', e.modelPatterns.join(','), '|', e.category);
