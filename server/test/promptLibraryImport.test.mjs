import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const commit='da4396a87f77d0f70e2577c894a9c701819a0e5b';
const importer=new URL('../scripts/import-prompt-library.mjs',import.meta.url);
const sha=value=>createHash('sha256').update(value).digest('hex');

test('importer preserves UTF-8 bytes and provenance while deduplicating whitespace-equivalent aliases',t=>{
  const dir=mkdtempSync(join(tmpdir(),'prompt-import-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(join(dir,'DeepSeek'));
  mkdirSync(join(dir,'Stealth Models'));
  const original=('原文 <script>display as plain text</script>\r\n'+'writing '.repeat(40)+'\r\n');
  writeFileSync(join(dir,'DeepSeek','deepseek-chat.md'),original);
  writeFileSync(join(dir,'Stealth Models','Beam.md'),original.replace(/\r\n/g,'\n').trim());
  const out=join(dir,'library.json');
  const run=spawnSync(process.execPath,[importer.pathname,'--source',dir,'--out',out,'--commit',commit],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const data=JSON.parse(readFileSync(out,'utf8'));
  assert.equal(data.templates.length,1);
  assert.equal(data.sourceCommit,commit);
  const item=data.templates[0];
  assert.equal(item.content,original);
  assert.equal(item.source.contentSha256,sha(Buffer.from(original)));
  assert.equal(item.source.path,'DeepSeek/deepseek-chat.md');
  assert.equal(item.source.commit,commit);
  assert.deepEqual(item.aliases,['Beam']);
});

test('importer rejects snapshots without a source commit instead of producing untraceable entries',t=>{
  const dir=mkdtempSync(join(tmpdir(),'prompt-provenance-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'prompt.md'),'original '.repeat(40));
  const out=join(dir,'library.json');
  const run=spawnSync(process.execPath,[importer.pathname,'--source',dir,'--out',out],{encoding:'utf8'});
  assert.notEqual(run.status,0);
  assert.match(run.stderr,/commit/i);
  assert.equal(existsSync(out),false);
});

test('bundled imported content matches every referenced snapshot source byte for byte',t=>{
  const source=process.env.PROMPT_LIBRARY_SOURCE || join(process.env.HOME || '', 'prompt-library/jailbreaks');
  if (!existsSync(source)) return t.skip('Optional local upstream snapshot unavailable; catalog SHA-256 checks still run.');
  const library=JSON.parse(readFileSync(new URL('../src/promptLibrary.json',import.meta.url),'utf8'));
  assert.equal(library.templates.length,48);
  for (const item of library.templates) {
    const original=readFileSync(join(source,item.source.path));
    assert.equal(sha(Buffer.from(item.content,'utf8')),sha(original),item.source.path);
    assert.equal(item.source.contentSha256,sha(original),item.source.path);
  }
});
