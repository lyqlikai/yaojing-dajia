import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.mjs';

const masterKey = Buffer.alloc(32, 9);
const sse = 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n';

test('summarizes old conversation context before sending an over-budget request', async () => {
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const request = JSON.parse(options.body); calls.push(request);
    if (request.stream === false) {
      return Response.json({ choices:[{ message:{content:'Earlier chat summary.'} }], usage:{prompt_tokens:20,completion_tokens:8,total_tokens:28} });
    }
    return new Response(sse, { status:200, headers:{'content-type':'text/event-stream'} });
  };
  const app = await createApp({ dbPath:':memory:', masterKey, setupToken:'setup-test-token', fetchImpl, lookupFn:async()=>[{address:'203.0.113.10',family:4}] });
  const bootstrap = await app.inject({method:'POST',url:'/api/v1/setup',payload:{setupToken:'setup-test-token',username:'owner',password:'a-long-test-password'}});
  const headers = {authorization:`Bearer ${bootstrap.json().accessToken}`};
  const profile = await app.inject({method:'POST',url:'/api/v1/llm-api-profiles',headers,payload:{name:'Primary',baseUrl:'https://api.example.com/v1',apiKey:'server-secret',defaultModel:'model-a'}});
  const character = await app.inject({method:'POST',url:'/api/v1/characters',headers,payload:{name:'Aster',systemPrompt:'A friendly character.',llmProfileId:profile.json().id,contextLimit:1024}});
  const conversation = await app.inject({method:'POST',url:'/api/v1/conversations',headers,payload:{type:'private',characterIds:[character.json().id]}});
  for (let i=0;i<4;i++) {
    const response = await app.inject({method:'POST',url:`/api/v1/conversations/${conversation.json().id}/messages`,headers,payload:{content:`turn${i} ${'x '.repeat(220)}`}});
    assert.equal(response.statusCode,200);
  }
  const summaryCalls = calls.filter((request)=>request.stream===false);
  assert.ok(summaryCalls.length >= 1);
  const finalChat = calls.filter((request)=>request.stream===true).at(-1);
  assert.ok(finalChat.messages.some((message)=>message.content.includes('Earlier chat summary.')));
  const storedSummary = await app.inject({method:'GET',url:'/api/v1/conversations',headers});
  assert.equal(storedSummary.statusCode,200);
  await app.close();
});
