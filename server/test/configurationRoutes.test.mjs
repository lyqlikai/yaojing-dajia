import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Restrict this audit to the bespoke product, not upstream Kelivo features.
test('all custom configuration editors use pages, leaving only memory deletion modal', () => {
  const directory = new URL('../../lib/features/yaojing_dajia/', import.meta.url);
  const sources = readdirSync(directory).filter(name => name.endsWith('.dart')).map(name => readFileSync(new URL(name, directory), 'utf8')).join('\n');
  assert.equal((sources.match(/showDialog\s*</g) ?? []).length, 1, 'only memory deletion confirmation remains');
  assert.equal(/showModalBottomSheet|showGeneralDialog|DialogRoute/.test(sources), false, 'configuration must use normal pages');
  assert.equal((sources.match(/AlertDialog\(/g) ?? []).length, 1);
  assert.ok(sources.includes("title: const Text('删除这条记忆？')"));
});
