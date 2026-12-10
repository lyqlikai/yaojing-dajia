import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, scryptSync } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import Database from 'better-sqlite3';
import { adminConfig, accessVerifier } from '../src/adminAccess.mjs';
import { createApp } from '../src/app.mjs';
const origin = 'https://admin.example.com';
const issuer = 'https://test-team.cloudflareaccess.com';
const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength:2048});
const jwk = {...publicKey.export({format:'jwk'}),kid:'fixture',alg:'RS256',use:'sig'};
const jwt = (claims = {}, key = privateKey, header = {}) => {
  const now = Math.floor(Date.now()/1000);
  const data = [ {alg:'RS256',kid:'fixture',...header}, {iss:issuer,aud:['app-audience'],email:'yorkluo@gmail.com',sub:'identity-1',iat:now,nbf:now-1,exp:now+300,...claims} ].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.');
  return `${data}.${sign('RSA-SHA256',Buffer.from(data),key).toString('base64url')}`;
};
const headers = (token = jwt()) => ({host:'admin.example.com','cf-access-jwt-assertion':token});
async function fixture(t, config = {}, overrides = {}) {
  const app = await createApp({masterKey:Buffer.alloc(32,7),setupToken:'setup-token-is-long-enough',fetchImpl:async()=>{throw new Error('provider forbidden');}, admin:{publicOrigin:origin,teamDomain:issuer,audience:'app-audience',...config},adminJwksFetch:async()=>new Response(JSON.stringify({keys:[jwk]})),...overrides});
  t.after(()=>app.close()); return app;
}
test('Access signature, issuer, audience, times, exact identity and raw Host enforced', async t=>{
 const app=await fixture(t);
 const ok=await app.inject({url:'/admin/session',headers:headers()});
 assert.equal(ok.statusCode,200); assert.equal(ok.json().accessEmail,'yorkluo@gmail.com');
 for(const claims of [{aud:['wrong']},{iss:issuer+'/'},{exp:1},{nbf:Math.floor(Date.now()/1000)+600},{email:'other@gmail.com'},{email:'Yorkluo@gmail.com'},{email:'lyqlikai@qq.com ',sub:'2'}]) {
   assert.equal((await app.inject({url:'/admin/session',headers:headers(jwt(claims))})).statusCode,403);
 }
 const {privateKey:wrong}=generateKeyPairSync('rsa',{modulusLength:2048});
 for(const token of ['',jwt({},wrong),jwt({},privateKey,{alg:'none'}),'bad.token.value']) assert.equal((await app.inject({url:'/admin/session',headers:headers(token)})).statusCode,403);
 assert.equal((await app.inject({url:'/admin/session',headers:{...headers(),host:'127.0.0.1','x-forwarded-host':'admin.example.com'}})).statusCode,403);
 assert.equal((await app.inject({url:'/admin/session',headers:{host:'admin.example.com','cf-access-authenticated-user-email':'yorkluo@gmail.com'}})).statusCode,403);
 assert.equal((await app.inject({url:'/admin/session',headers:headers(jwt({email:'lyqlikai@qq.com',sub:'2'}))})).statusCode,200);
});

test('cookie session setup, CSRF, owner binding, BFF reuse, logout and mobile separation',async t=>{
 const app=await fixture(t);
 let res=await app.inject({url:'/admin/session',headers:headers()});
 let state=res.json(); let cookie=res.headers['set-cookie'].split(';')[0];
 assert.ok(state.csrfToken); assert.equal(state.initialized,false);
 assert.match(res.headers['set-cookie'],/HttpOnly/); assert.match(res.headers['set-cookie'],/Secure/); assert.match(res.headers['set-cookie'],/SameSite=Strict/);
 const req=(url,method='GET',payload,extra={})=>app.inject({url,method,payload,headers:Object.fromEntries(Object.entries({...headers(),cookie,origin,'x-csrf-token':state.csrfToken,...extra}).filter(([,v])=>v!==undefined))});
 const credentials={setupToken:'setup-token-is-long-enough',username:'admin',password:'a-strong-password-for-owner'};
 for(const extra of [{origin:undefined},{origin:'https://evil.example'},{'x-csrf-token':'wrong'},{'x-csrf-token':'é'.repeat(43)}]) assert.equal((await req('/admin/session/setup','POST',credentials,extra)).statusCode,403);
 assert.equal((await req('/admin/api/v1/characters')).statusCode,401);
 res=await req('/admin/session/setup','POST',credentials); assert.equal(res.statusCode,201); assert.equal(res.json().accessToken,undefined); assert.equal(res.json().authenticated,true);
 state=res.json(); cookie=res.headers['set-cookie'].split(';')[0];
 assert.equal((await req('/admin/api/v1/characters','POST',{name:'managed character'})).statusCode,201);
 assert.equal((await req('/admin/api/v1/characters')).json().items.length,1);
 const profile=await req('/admin/api/v1/llm-api-profiles','POST',{name:'Settings profile',baseUrl:'https://example.com/v1',apiKey:'fixture-key',defaultModel:'model'});
 assert.equal(profile.statusCode,201);
 assert.equal((await req('/admin/api/v1/llm-prompt-templates')).statusCode,200);
 const generation=await req(`/admin/api/v1/llm-api-profiles/${profile.json().id}/model-generation`,'PUT',{modelId:'model',dialect:'openai-compatible',parameters:{temperature:0}});
 assert.equal(generation.statusCode,200,generation.body);
 assert.equal((await req(`/admin/api/v1/llm-api-profiles/${profile.json().id}/model-generation`)).json().items[0].parameters.temperature,0);
 assert.equal((await app.inject({url:'/api/v1/characters',headers:{cookie}})).statusCode,401);
 assert.equal((await req('/admin/api/v1/conversations/x/messages','POST',{content:'no chat'})).statusCode,404);
 assert.equal((await req('/admin/api/v1/auth/login','POST',credentials)).statusCode,404);
 assert.equal((await req('/admin/api/v1/media-configs','GET',undefined,{'cf-access-jwt-assertion':jwt({email:'lyqlikai@qq.com',sub:'identity-2'})})).statusCode,401);
 res=await req('/admin/session/logout','POST',{}); assert.equal(res.statusCode,200); assert.equal(res.json().authenticated,false);
 assert.equal((await req('/admin/api/v1/characters')).statusCode,401);
 res=await app.inject({url:'/admin/session',headers:headers()}); state=res.json();cookie=res.headers['set-cookie'].split(';')[0];
 res=await req('/admin/session/login','POST',credentials); assert.equal(res.statusCode,200); assert.equal(res.json().authenticated,true); assert.equal(res.json().accessToken,undefined);
});

test('only exact configured admin Host redirects root; chat and spoofed hosts remain unchanged',async t=>{
 const app=await fixture(t);
 for(const method of ['GET','HEAD']) {
  const res=await app.inject({method,url:'/',headers:{host:'admin.example.com'}});
  assert.equal(res.statusCode,302);assert.equal(res.headers.location,'/admin/');assert.equal(res.headers['cache-control'],'no-store');
 }
 for(const host of ['chat.example.com','127.0.0.1','admin.example.com:443','ADMIN.example.com','admin.example.com.attacker.test']) {
  const res=await app.inject({url:'/',headers:{host,'x-forwarded-host':'admin.example.com'}});
  assert.equal(res.statusCode,404);assert.equal(res.headers.location,undefined);
 }
 assert.equal((await app.inject({method:'POST',url:'/',headers:{host:'admin.example.com'}})).statusCode,404);
 const unconfigured=await createApp({masterKey:Buffer.alloc(32,7),setupToken:'setup-token-is-long-enough'});t.after(()=>unconfigured.close());
 assert.equal((await unconfigured.inject({url:'/',headers:{host:'admin.example.com'}})).statusCode,404);
});

test('static admin is Access protected, CSP restricted, safe types and traversal closed',async t=>{
 const app=await fixture(t);
 assert.equal((await app.inject({url:'/admin/'})).statusCode,403);
 const page=await app.inject({url:'/admin/',headers:headers()});
 assert.equal(page.statusCode,200);assert.match(page.headers['content-type'],/^text\/html/);assert.equal(page.headers['cache-control'],'no-store');
 assert.match(page.headers['content-security-policy'],/default-src 'none'/);
 const script=await app.inject({url:'/admin/forms.mjs',headers:headers()});assert.equal(script.statusCode,200);assert.match(script.headers['content-type'],/javascript/);
 for(const path of ['/admin/%2e%2e/src/security.mjs','/admin/..%2fsrc/security.mjs','/admin/.env','/admin/src/app.mjs','/admin/api/v1/unknown','/admin/missing.mjs']) assert.equal((await app.inject({url:path,headers:headers()})).statusCode,404,path);
 assert.equal((await app.inject({url:'/admin/characters',headers:headers()})).statusCode,200);
});

test('JWKS cache rotates keys, bounds refreshes and fails closed on expiry or fetch errors',async()=>{
 let now=Date.now(), calls=0, fail=false;
 let keys=[jwk];
 const config=adminConfig({publicOrigin:origin,teamDomain:issuer,audience:'app-audience'});
 const check=accessVerifier(config,async (url,options)=>{
  assert.equal(url,issuer+'/cdn-cgi/access/certs'); assert.equal(options.redirect,'error');calls++;
  if(fail)throw new Error('offline');return new Response(JSON.stringify({keys}));
 },()=>now);
 await check(jwt());await check(jwt());assert.equal(calls,1);
 const rotated=generateKeyPairSync('rsa',{modulusLength:2048});
 keys=[{...rotated.publicKey.export({format:'jwk'}),kid:'rotated',use:'sig',alg:'RS256'}];
 const token=jwt({},rotated.privateKey,{kid:'rotated',jku:'http://127.0.0.1/never'});
 await assert.rejects(()=>check(token));assert.equal(calls,1);
 now+=31000;await check(token);assert.equal(calls,2);
 await assert.rejects(()=>check(jwt()));assert.equal(calls,2);
 now+=301000;fail=true;await assert.rejects(()=>check(token));assert.equal(calls,3);
 await assert.rejects(()=>check(token));assert.equal(calls,3);
});

test('prelogin sessions expire and bounded capacity evicts old cookies',async t=>{
 let time=Date.now();const app=await fixture(t,{}, {adminClock:()=>time});
 const first=await app.inject({url:'/admin/session',headers:headers()});
 const cookie=first.headers['set-cookie'].split(';')[0],csrf=first.json().csrfToken;
 time+=900001;
 const expired=await app.inject({url:'/admin/session/logout',method:'POST',headers:{...headers(),cookie,origin,'x-csrf-token':csrf},payload:{}});
 assert.equal(expired.statusCode,403);
 const second=await app.inject({url:'/admin/session',headers:headers()});
 for(let i=0;i<256;i++) await app.inject({url:'/admin/session',headers:headers()});
 assert.equal((await app.inject({url:'/admin/session/logout',method:'POST',headers:{...headers(),cookie:second.headers['set-cookie'].split(';')[0],origin,'x-csrf-token':second.json().csrfToken},payload:{}})).statusCode,403);
 const fresh=await app.inject({url:'/admin/session',headers:headers()});
 const auth=await app.inject({url:'/admin/session/setup',method:'POST',headers:{...headers(),cookie:fresh.headers['set-cookie'].split(';')[0],origin,'x-csrf-token':fresh.json().csrfToken},payload:{setupToken:'setup-token-is-long-enough',username:'expiry-owner',password:'a-long-secure-password'}});
 assert.equal(auth.statusCode,201);
 time+=8*60*60*1000+1;
 assert.equal((await app.inject({url:'/admin/api/v1/characters',headers:{...headers(),cookie:auth.headers['set-cookie'].split(';')[0]}})).statusCode,401);
});

test('BFF keeps private media configuration and avatar ownership separate across app logins',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'admin-security-'));
 const app=await fixture(t,{}, {dbPath:join(dir,'test.sqlite')});
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const password='a-strong-password-for-owner';
 const mobile=await app.inject({url:'/api/v1/setup',method:'POST',payload:{setupToken:'setup-token-is-long-enough',username:'first-owner',password}});
 assert.equal(mobile.statusCode,201);
 const bearer=mobile.json().accessToken;
 const db=new Database(join(dir,'test.sqlite'));
 db.prepare('INSERT INTO users VALUES(?,?,?,?)').run('second-id','second-owner',`scrypt$salt$${scryptSync(password,'salt',64).toString('hex')}`,new Date().toISOString());db.close();
 async function login(username,email,sub) {
  const h=headers(jwt({email,sub}));let r=await app.inject({url:'/admin/session',headers:h});
  r=await app.inject({url:'/admin/session/login',method:'POST',payload:{username,password},headers:{...h,cookie:r.headers['set-cookie'].split(';')[0],origin,'x-csrf-token':r.json().csrfToken}});
  assert.equal(r.statusCode,200);
  return {h:{...h,cookie:r.headers['set-cookie'].split(';')[0],origin,'x-csrf-token':r.json().csrfToken},user:r.json().user};
 }
 const a=await login('first-owner','yorkluo@gmail.com','a'),b=await login('second-owner','lyqlikai@qq.com','b');
 assert.notEqual(a.user.id,b.user.id);
 const write=await app.inject({url:'/admin/api/v1/media-configs/mimo',method:'PUT',headers:a.h,payload:{apiKey:'private-first-key'}});assert.equal(write.statusCode,200);
 assert.equal((await app.inject({url:'/admin/api/v1/media-configs',headers:b.h})).json().items.find(x=>x.provider==='mimo').hasApiKey,false);
 const upload=await app.inject({url:'/admin/api/v1/character-avatars',method:'POST',headers:a.h,payload:{data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1kAAAAASUVORK5CYII='}});
 assert.equal(upload.statusCode,201);
 const avatar=upload.json().avatarUrl;
 assert.equal((await app.inject({url:'/admin'+avatar,headers:a.h})).statusCode,200);
 assert.equal((await app.inject({url:'/admin'+avatar,headers:b.h})).statusCode,404);
 const inspect=new Database(join(dir,'test.sqlite'));
 const count=inspect.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
 assert.equal((await app.inject({url:'/admin/session/logout',method:'POST',headers:a.h,payload:{}})).statusCode,200);
 assert.equal(inspect.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,count-1);inspect.close();
 assert.equal((await app.inject({url:'/api/v1/media-configs',headers:{authorization:`Bearer ${bearer}`}})).statusCode,200);
});

test('real local HTTP JWKS fixture verifies signed JWT and enforces bounded key responses',async t=>{
 let body=JSON.stringify({keys:[jwk]});
 const server=createServer((_req,res)=>{res.setHeader('Content-Type','application/json');res.end(body);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeIdleConnections();}));
 const config=adminConfig({publicOrigin:origin,teamDomain:issuer,audience:'app-audience'});
 const localFetch=(url,options)=>{assert.equal(url,issuer+'/cdn-cgi/access/certs');return fetch(`http://127.0.0.1:${server.address().port}/certs`,options);};
 assert.equal((await accessVerifier(config,localFetch)(jwt())).email,'yorkluo@gmail.com');
 for(const invalid of ['x'.repeat(65537),JSON.stringify({keys:Array(17).fill(jwk)}),JSON.stringify({keys:[]})]) {
  body=invalid;await assert.rejects(()=>accessVerifier(config,localFetch)(jwt()));
 }
});

test('production admin configuration rejects partial, HTTP, credentialed and arbitrary JWKS origins',()=>{
 const good={publicOrigin:origin,teamDomain:issuer,audience:'app-audience'};
 assert.equal(adminConfig(undefined),null);assert.equal(adminConfig({}),null);
 for(const bad of [{audience:undefined},{publicOrigin:'http://admin.example.com'},{publicOrigin:'https://127.0.0.1'},{publicOrigin:origin+'/'},{publicOrigin:'https://user@admin.example.com'},{teamDomain:'https://127.0.0.1'},{teamDomain:'https://test.cloudflareaccess.com.attacker.example'},{teamDomain:issuer+'/other'},{audience:'one two'}]) assert.throws(()=>adminConfig({...good,...bad}));
});

test('invalid admin config aborts before opening or migrating application database',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'admin-invalid-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const dbPath=join(dir,'must-not-exist.sqlite');
 await assert.rejects(()=>createApp({dbPath,masterKey:Buffer.alloc(32,7),setupToken:'setup-token-is-long-enough',admin:{publicOrigin:origin}}));
 assert.equal(existsSync(dbPath),false);
});

test('browser can unlink a character model explicitly; omitted association and other settings survive disk restart', async t => {
 const dir=await mkdtemp(join(tmpdir(),'admin-unlink-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const dbPath=join(dir,'test.sqlite');const app=await fixture(t,{}, {dbPath});
 let r=await app.inject({url:'/admin/session',headers:headers()});
 r=await app.inject({url:'/admin/session/setup',method:'POST',headers:{...headers(),origin,cookie:r.headers['set-cookie'].split(';')[0],'x-csrf-token':r.json().csrfToken},payload:{setupToken:'setup-token-is-long-enough',username:'unlink-owner',password:'a-strong-password-for-owner'}});
 const h={...headers(),origin,cookie:r.headers['set-cookie'].split(';')[0],'x-csrf-token':r.json().csrfToken};
 const req=(path,method='GET',payload)=>app.inject({url:'/admin/api/v1'+path,method,payload,headers:h});
 const profile=(await req('/llm-api-profiles','POST',{name:'profile',baseUrl:'https://example.com/v1',apiKey:'fixture-key',defaultModel:'same-model'})).json();
 const c=(await req('/characters','POST',{name:'linked',llmProfileId:profile.id,systemPrompt:'preserve persona',modelOverride:'override-model',generation:{temperature:0.7}})).json();
 assert.ok(profile.id);assert.equal(c.llmProfileId,profile.id);
 r=await req('/characters/'+c.id,'PUT',{description:'edited without association'});assert.equal(r.statusCode,200);assert.equal(r.json().llmProfileId,profile.id);
 r=await req('/characters/'+c.id,'PUT',{llmProfileId:null});assert.equal(r.statusCode,200);assert.equal(r.json().llmProfileId,null);assert.equal(r.json().effectiveModel,'override-model');
 const saved=(await req('/characters')).json().items.find(x=>x.id===c.id);assert.equal(saved.llmProfileId,null);assert.equal(saved.systemPrompt,'preserve persona');assert.equal(saved.modelOverride,'override-model');assert.deepEqual(saved.generation,{temperature:0.7});
 assert.equal((await req('/llm-api-profiles/'+profile.id,'DELETE')).statusCode,200);
 // Reopen the same disk database without changing schema or touching legacy rows.
 const reopened=await fixture(t,{}, {dbPath});
 const login=await reopened.inject({url:'/api/v1/auth/login',method:'POST',payload:{username:'unlink-owner',password:'a-strong-password-for-owner'}});
 const persisted=(await reopened.inject({url:'/api/v1/characters',headers:{authorization:'Bearer '+login.json().accessToken}})).json().items.find(x=>x.id===c.id);
 assert.equal(persisted.llmProfileId,null);assert.equal(persisted.systemPrompt,'preserve persona');assert.equal(persisted.description,'edited without association');
});

test('runtime container packages every locally served admin entry asset', async () => {
 const dockerfile=await import('node:fs/promises').then(fs=>fs.readFile(new URL('../Dockerfile',import.meta.url),'utf8'));
 assert.match(dockerfile,/COPY\s+--chown=app:app\s+admin\s+\.\/admin/);
 for(const asset of ['index.html','app.mjs','forms.mjs','style.css']) assert.ok(existsSync(new URL('../admin/'+asset,import.meta.url)));
});

test('admin fails closed without configuration and never trusts email header',async t=>{
 const app=await createApp({masterKey:Buffer.alloc(32,7),setupToken:'setup-token-is-long-enough'});t.after(()=>app.close());
 const res=await app.inject({url:'/admin/session',headers:{'cf-access-authenticated-user-email':'yorkluo@gmail.com'}});
 assert.equal(res.statusCode,503);
 assert.equal((await app.inject('/healthz')).statusCode,200);
});
