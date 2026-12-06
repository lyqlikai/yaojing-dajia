import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

async function fixture(t) {
  const calls = [];
  const app = await createApp({ masterKey: Buffer.alloc(32, 7), setupToken: 'setup-test-token', lookupFn: async () => [{address:'203.0.113.10',family:4}], fetchImpl: async (url, options) => {
    calls.push({url, headers:options.headers, ...JSON.parse(options.body)});
    return new Response('data: {"choices":[{"delta":{"content":"reply"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {headers:{'content-type':'text/event-stream'}});
  }});
  t.after(() => app.close());
  const setup = await app.inject({method:'POST',url:'/api/v1/setup',payload:{setupToken:'setup-test-token',username:'owner',password:'a-long-test-password'}});
  const headers = {authorization:`Bearer ${setup.json().accessToken}`};
  let requestSequence = 0;
  const req = (method, path, payload) => app.inject({method,url:'/api/v1'+path,headers:{...headers,...(path.endsWith('/jobs') ? {'idempotency-key':`request-${++requestSequence}`} : {})},payload});
  const profile = (await req('POST','/llm-api-profiles',{name:'One',baseUrl:'https://one.example/v1',apiKey:'secret',defaultModel:'default'})).json();
  return {app, calls, req, profile};
}

test('actual outgoing private/group legacy and job payloads select override prompt and isolate profiles', async t => {
  const {req, calls, profile} = await fixture(t);
  await req('PUT',`/llm-api-profiles/${profile.id}/model-prompts`,{modelId:'override',enabled:true,prompt:'Priority fiction style'});
  await req('PUT',`/llm-api-profiles/${profile.id}/model-prompts`,{modelId:'default',enabled:true,prompt:'WRONG DEFAULT'});
  const other = (await req('POST','/llm-api-profiles',{name:'Other',baseUrl:'https://other.example/v1',apiKey:'other-secret',defaultModel:'override'})).json();
  for (const type of ['private','group']) {
    for (const profileId of [profile.id,other.id]) {
      const c = (await req('POST','/characters',{name:'Aster',systemPrompt:'PERSONA',llmProfileId:profileId,modelOverride:'override'})).json();
      const conv = (await req('POST','/conversations',{type,characterIds:[c.id]})).json();
      for (const transport of ['messages','jobs']) {
        const before = calls.length;
        const result = await req('POST',`/conversations/${conv.id}/${transport}`,{content:'hello',speakerId:c.id});
        assert.equal(result.statusCode, transport === 'jobs' ? 202 : 200, result.body);
        if (transport === 'jobs') {
          let status;
          for (let i=0;i<100;i++) {
            const job = (await req('GET',`/jobs/${result.json().jobId}`)).json();
            status = job.status;
            if (['failed','succeeded'].includes(status)) break;
            await new Promise(r=>setTimeout(r,5));
          }
          assert.equal(status,'succeeded');
        }
        assert.equal(calls.length,before+1);
        const outgoing = calls.at(-1);
        assert.equal(outgoing.model,'override');
        assert.equal(outgoing.messages[0].content === 'Priority fiction style',profileId === profile.id);
        assert.equal(outgoing.messages.filter(m=>m.content==='Priority fiction style').length,profileId === profile.id ? 1 : 0);
        assert.ok(outgoing.messages.some(m=>m.role==='system' && m.content.includes('PERSONA')));
        assert.ok(!outgoing.messages.some(m=>m.content==='WRONG DEFAULT'));
      }
      const history = (await req('GET',`/conversations/${conv.id}/messages`)).json().items;
      assert.ok(history.every(m=>!m.content.includes('Priority fiction style')));
    }
  }
});

test('model priority prompts persist per profile/model and validate without leaking secrets', async t => {
  const {req, profile} = await fixture(t);
  const path = `/llm-api-profiles/${profile.id}/model-prompts`;
  const saved = await req('PUT',path,{modelId:'vendor/model-a',enabled:true,prompt:'Write vivid fictional dialogue.'});
  assert.equal(saved.statusCode,200,saved.body);
  assert.deepEqual((await req('GET',path)).json().items,[{modelId:'vendor/model-a',enabled:true,prompt:'Write vivid fictional dialogue.'}]);
  assert.equal((await req('PUT',path,{modelId:'vendor/model-a',enabled:false,prompt:''})).statusCode,200);
  for (const payload of [{modelId:'',enabled:true,prompt:'x'},{modelId:'a',enabled:'yes',prompt:'x'},{modelId:'a',enabled:true,prompt:'x'.repeat(40001)},{modelId:'a',enabled:true,prompt:7},{modelId:' a ',enabled:true,prompt:'x'},{modelId:'a'.repeat(513),enabled:true,prompt:'x'}]) {
    assert.equal((await req('PUT',path,payload)).statusCode,400);
  }
  assert.equal((await req('PUT','/llm-api-profiles/missing/model-prompts',{modelId:'a',enabled:true,prompt:'x'})).statusCode,404);
  assert.equal((await req('GET','/llm-api-profiles')).body.includes('secret'),false);
});

test('profile/model settings edits preserve stored provider headers and key', async t => {
  const {req,calls} = await fixture(t);
  const profile=(await req('POST','/llm-api-profiles',{name:'Provider',baseUrl:'https://api.example/v1',apiKey:'test-existing-key',defaultModel:'old',customHeaders:{'X-Organization':'example'}})).json();
  const updated=await req('PUT',`/llm-api-profiles/${profile.id}`,{name:profile.name,baseUrl:profile.baseUrl,defaultModel:'new'});
  assert.equal(updated.statusCode,200);
  const character=(await req('POST','/characters',{name:'Fairy',llmProfileId:profile.id})).json();
  const conversation=(await req('POST','/conversations',{type:'private',characterIds:[character.id]})).json();
  assert.equal((await req('POST',`/conversations/${conversation.id}/messages`,{content:'Hello'})).statusCode,200);
  assert.equal(calls.at(-1).headers['X-Organization'],'example');
  assert.equal(updated.json().hasApiKey,true);
});

test('disabled/empty model prompts do not inject; updates apply to every actual model call', async t => {
  const {calls, req, profile} = await fixture(t);
  const character = (await req('POST','/characters',{name:'Fairy',systemPrompt:'Keep persona',llmProfileId:profile.id,modelOverride:'override'})).json();
  const conversation = (await req('POST','/conversations',{type:'private',characterIds:[character.id]})).json();
  const path = `/llm-api-profiles/${profile.id}/model-prompts`;
  for (const config of [
    {enabled:false,prompt:'Disabled text'},
    {enabled:true,prompt:''},
    {enabled:true,prompt:'   \n  '},
    {enabled:true,prompt:'First version'},
    {enabled:true,prompt:'Updated version'},
    {enabled:false,prompt:'Updated version'},
  ]) {
    assert.equal((await req('PUT',path,{modelId:'override',...config})).statusCode,200);
    const before = calls.length;
    assert.equal((await req('POST',`/conversations/${conversation.id}/messages`,{content:'Continue'})).statusCode,200);
    assert.equal(calls.length,before+1);
    const outgoing = calls.at(-1);
    const injected = config.enabled && config.prompt.trim().length > 0;
    assert.equal(outgoing.messages[0].content,injected ? config.prompt : 'You are Fairy.\n\nKeep persona');
    assert.equal(outgoing.messages.filter(m => m.content === config.prompt).length,injected ? 1 : 0);
    assert.ok(outgoing.messages.some(m => m.role === 'system' && m.content.includes('Keep persona')));
  }
  const history=(await req('GET',`/conversations/${conversation.id}/messages`)).body;
  assert.ok(!history.includes('First version') && !history.includes('Updated version'));
});

test('additive startup migration preserves old records; prompt config survives restart and cascades on profile delete', async t => {
  const directory=mkdtempSync(join(tmpdir(),'yaojing-model-prompts-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const dbPath=join(directory,'app.sqlite');
  const options={dbPath,setupToken:'setup-test-token',masterKey:Buffer.alloc(32,7),lookup:async()=>[{address:'203.0.113.10',family:4}]};
  let app=await createApp(options);
  t.after(()=>app?.close());
  const setup=await app.inject({method:'POST',url:'/api/v1/setup',payload:{setupToken:'setup-test-token',username:'owner',password:'a-long-test-password'}});
  const headers={authorization:`Bearer ${setup.json().accessToken}`};
  const req=(method,path,payload)=>app.inject({method,url:'/api/v1'+path,headers,payload});
  const profile=(await req('POST','/llm-api-profiles',{name:'Existing profile',baseUrl:'https://api.example/v1',apiKey:'persisted-secret',defaultModel:'a'})).json();
  const character=(await req('POST','/characters',{name:'Existing character',llmProfileId:profile.id,systemPrompt:'Original persona'})).json();
  await app.close(); app=null;
  const legacy=new Database(dbPath);
  legacy.exec('DROP TABLE llm_model_prompts');
  legacy.close();
  app=await createApp(options);
  const path=`/llm-api-profiles/${profile.id}/model-prompts`;
  assert.deepEqual((await req('GET',path)).json(),{items:[]});
  assert.equal((await req('GET','/characters')).json().items.find(c=>c.id===character.id).systemPrompt,'Original persona');
  const saved={modelId:'a',enabled:true,prompt:'Persisted style'};
  assert.equal((await req('PUT',path,saved)).statusCode,200);
  await app.close(); app=null;
  app=await createApp(options);
  assert.deepEqual((await req('GET',path)).json(),{items:[saved]});
  assert.equal((await req('GET','/llm-api-profiles')).json().items.find(p=>p.id===profile.id).hasApiKey,true);
  assert.equal((await req('DELETE',`/characters/${character.id}`)).statusCode,200);
  assert.equal((await req('DELETE',`/llm-api-profiles/${profile.id}`)).statusCode,200);
  assert.equal((await req('GET',path)).statusCode,404);
  const inspection=new Database(dbPath,{readonly:true});
  assert.equal(inspection.prepare('SELECT count(*) AS n FROM llm_model_prompts').get().n,0);
  inspection.close();
});
