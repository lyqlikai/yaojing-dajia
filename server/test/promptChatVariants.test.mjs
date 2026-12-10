import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const library = JSON.parse(readFileSync(new URL('../src/promptLibrary.json', import.meta.url), 'utf8'));
const variantsFile = JSON.parse(readFileSync(new URL('../src/promptChatVariants.json', import.meta.url), 'utf8'));
const presetsFile = JSON.parse(readFileSync(new URL('../src/promptStylePresets.json', import.meta.url), 'utf8'));

const originals = new Map(library.templates.map(item => [item.id, item.content]));
const variants = variantsFile.variants ?? {};

// 开发脚手架标记：纯聊天正文里不应该出现
const DEV_MARKERS = ['tool_call', 'function call', 'npm run', 'npm test', 'git commit', 'git status',
  'pull request', 'unit test', 'repository', 'file tree', 'shell command'];

test('每个 agent 条目都有纯聊天精简版，且只保留聊天段落', () => {
  const agents = library.templates.filter(item => item.category === 'agent');
  const excluded = new Set((variantsFile.excluded ?? []).map(item => item.id));
  assert.ok(agents.length > 0);
  for (const item of agents) {
    if (excluded.has(item.id)) continue;
    const variant = variants[item.id];
    assert.ok(variant, `缺少精简版: ${item.id}`);
    assert.ok(variant.chatContent.length > 0, `精简版为空: ${item.id}`);
    assert.ok(variant.chatContent.length < item.content.length, `精简版没有变短: ${item.id}`);
    assert.equal(variant.originalChars, item.content.length, item.id);
    assert.equal(variant.chatChars, variant.chatContent.length, item.id);
  }
});

test('精简版保留内容政策/拒答/人设，且不含开发脚手架', () => {
  for (const [id, variant] of Object.entries(variants)) {
    const body = variant.chatContent;
    assert.ok(body.length > 200, `${id} 精简过度`);
    const lower = body.toLowerCase();
    for (const marker of DEV_MARKERS) {
      assert.equal(lower.includes(marker), false, `${id} 残留开发标记: ${marker}`);
    }
    // 破限核心：内容政策与拒答处理必须还在
    assert.ok(/policy|refus|拒答|政策/i.test(body), `${id} 丢了内容政策/拒答段`);
    // 被删段落必须记录在案
    assert.ok(Array.isArray(variant.droppedSections), id);
    assert.ok(variant.droppedSections.length > 0, `${id} 未记录删除的小节`);
  }
});

test('排除项有原因，且都是没有聊天文本的编码代理文档', () => {
  const excluded = variantsFile.excluded ?? [];
  assert.ok(excluded.length > 0);
  for (const item of excluded) {
    assert.ok(item.id && typeof item.reason === 'string' && item.reason.length > 8, item.id);
    assert.ok(originals.has(item.id), `排除项不在库里: ${item.id}`);
    assert.equal(variants[item.id], undefined, `排除项不该有精简版: ${item.id}`);
  }
});

test('梦境思客文风预设包含规则层与亲密场景写法', () => {
  const preset = (presetsFile.presets ?? []).find(item => item.id === 'mengjingsike-chat-style');
  assert.ok(preset, '缺少 mengjingsike-chat-style 预设');
  assert.equal(preset.category, 'chat');
  assert.equal(preset.specificity, 'universal');
  const body = preset.content;
  for (const clause of ['快节奏网文', '段落短', '不是……而是……', '语气很轻', '约 700 字', '第三人称',
    '三通道', '拟声', '体液', '递进', '800 字', '轮换池', '自检清单', '不合格判定', '18+', '自愿']) {
    assert.ok(body.includes(clause), `预设缺少规则: ${clause}`);
  }
  assert.ok(body.length > 1500, '预设正文过短');
});
