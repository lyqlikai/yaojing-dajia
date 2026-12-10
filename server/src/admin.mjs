import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { realpath, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep, extname } from 'node:path';
import { adminConfig, accessVerifier } from './adminAccess.mjs';

const STATIC_ROOT=fileURLToPath(new URL('../admin/',import.meta.url));
const CSP="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob: data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'";
const TYPES={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
async function staticPage(path,reply) {
  if (!/^\/admin(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*\/?$/.test(path) || path.split('/').some(x=>x==='..'||x.startsWith('.'))) return reply.code(404).send({error:'not_found'});
  const resource=path.slice('/admin'.length);
  const file=resource===''||resource==='/'||!extname(resource)?'index.html':resource.slice(1);
  if(!TYPES[extname(file)]) return reply.code(404).send({error:'not_found'});
  try {
    const root=await realpath(STATIC_ROOT), target=await realpath(resolve(root,file));
    if(!target.startsWith(root+sep)) return reply.code(404).send({error:'not_found'});
    const body=await readFile(target);
    return reply.header('Content-Security-Policy',CSP).type(TYPES[extname(file)]).send(body);
  } catch {return reply.code(404).send({error:'not_found'});}
}

const digest=value=>createHash('sha256').update(value).digest('hex');
const random=()=>randomBytes(32).toString('base64url');
const COOKIE='__Secure-admin_session';
const MAX_SESSIONS=256;
const TTL=8*60*60*1000;
const safeEqual=(a,b)=>typeof a==='string' && /^[A-Za-z0-9_-]{43}$/.test(a) && typeof b==='string' && a.length===b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b));
const allowedRoutes = [
  ['GET', /^\/(?:me|stats|llm-api-profiles|llm-prompt-templates|characters|media-configs|conversations)$/],
  ['POST', /^\/(?:llm-api-profiles|characters|character-avatars|conversations)$/],
  ['PUT|DELETE', /^\/(?:llm-api-profiles|characters)\/[^/]+$/],
  ['GET', /^\/llm-api-profiles\/[^/]+\/(?:models|model-prompts|model-generation)$/],
  ['PUT', /^\/llm-api-profiles\/[^/]+\/model-prompts$/],
  ['PUT', /^\/llm-api-profiles\/[^/]+\/model-generation$/],
  ['PUT', /^\/media-configs\/[^/]+$/],
  ['GET|PUT', /^\/characters\/[^/]+\/voice$/],
  ['GET', /^\/characters\/[^/]+\/album$/],
  ['GET|POST', /^\/characters\/[^/]+\/memories$/],
  ['PUT|DELETE', /^\/characters\/[^/]+\/memories\/[^/]+$/],
  ['GET', /^\/(?:character-avatars|media)\/[^/]+$/],
];
export function registerAdmin(app, {config:input, jwksFetch, clock=Date.now, revokeToken=()=>{}}={}) {
  const config=adminConfig(input);
  const verify=config && accessVerifier(config,jwksFetch);
  app.get('/',async(request,reply)=>{
    if(!config || request.headers.host!==config.host) return reply.code(404).send({error:'not_found'});
    return reply.header('Cache-Control','no-store').redirect('/admin/',302);
  });
  const sessions=new Map();
  function remove(key) { const s=sessions.get(key); if(s?.bearer) revokeToken(s.bearer); sessions.delete(key); }
  function sweep() { for(const [key,s] of sessions) if(s.expires<=clock()) remove(key); }
  const timer=setInterval(sweep,60000); timer.unref();
  app.addHook('onClose',async()=>{clearInterval(timer);sessions.clear();});
  function create(identity,reply,auth) {
    sweep(); while(sessions.size>=MAX_SESSIONS) remove(sessions.keys().next().value);
    const token=random(), key=digest(token);
    const s={identity,csrf:random(),expires:clock()+(auth?TTL:900000),bearer:auth?.accessToken,user:auth?.user};
    sessions.set(key,s);
    reply.header('Set-Cookie',`${COOKIE}=${token}; Path=/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${auth?TTL/1000:900}`);
    return {key,s};
  }
  async function shape(s,identity) {
    const status=await app.inject({url:'/api/v1/setup/status'});
    return {authenticated:Boolean(s?.bearer),csrfToken:s?.csrf,accessIdentity:{email:identity.email},accessEmail:identity.email,user:s?.user??null,initialized:status.json().initialized};
  }
  async function handler(request,reply) {
    reply.header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff').header('Referrer-Policy','no-referrer');
    if (!config) return reply.code(503).send({error:'admin_unavailable'});
    if (request.headers.host!==config.host) return reply.code(403).send({error:'access_denied'});
    let identity;
    try { identity=await verify(request.headers['cf-access-jwt-assertion']); } catch { return reply.code(403).send({error:'access_denied'}); }
    const path=request.url.split('?')[0];
    const cookies=(request.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
    const raw=cookies.length===1?cookies[0].slice(COOKIE.length+1):'';
    let key=/^[A-Za-z0-9_-]{43}$/.test(raw)?digest(raw):null;
    let s=key?sessions.get(key):null;
    if(s && s.expires<=clock()) {remove(key);s=null;}
    if(s && (s.identity.email!==identity.email || s.identity.sub!==identity.sub)) s=null;
    if (!['GET','HEAD','OPTIONS'].includes(request.method)) {
      if(request.headers.origin!==config.publicOrigin || !s || !safeEqual(request.headers['x-csrf-token'],s.csrf)) return reply.code(403).send({error:'csrf_denied'});
    }
    if(path==='/admin/session' && request.method==='GET') {
      if(!s) ({s,key}=create(identity,reply));
      if(s.bearer) {
        const check=await app.inject({url:'/api/v1/me',headers:{authorization:`Bearer ${s.bearer}`}});
        if(check.statusCode!==200) {remove(key);({s,key}=create(identity,reply));}
      }
      return shape(s,identity);
    }
    if(request.method==='POST' && ['/admin/session/login','/admin/session/setup'].includes(path)) {
      const result=await app.inject({method:'POST',url:path.endsWith('/setup')?'/api/v1/setup':'/api/v1/auth/login',payload:request.body,remoteAddress:request.ip});
      if(result.statusCode>=400) return reply.code(result.statusCode).send(result.json());
      remove(key); ({s,key}=create(identity,reply,result.json()));
      return reply.code(result.statusCode).send(await shape(s,identity));
    }
    if(path==='/admin/session/logout' && request.method==='POST') {
      remove(key); ({s,key}=create(identity,reply));
      return {...await shape(s,identity),ok:true};
    }
    if(path.startsWith('/admin/api/v1/')) {
      const resource=path.slice('/admin/api/v1'.length);
      if(!allowedRoutes.some(([methods,re])=>methods.split('|').includes(request.method)&&re.test(resource)) || /[%\\\x00-\x20]/.test(resource)) return reply.code(404).send({error:'not_found'});
      if(!s?.bearer) return reply.code(401).send({error:'unauthorized'});
      const result=await app.inject({method:request.method,url:request.url.slice('/admin'.length),headers:{authorization:`Bearer ${s.bearer}`,...(request.headers['content-type']?{'content-type':request.headers['content-type']}:{})},payload:request.body,remoteAddress:request.ip});
      if(result.statusCode===401) remove(key);
      if(result.headers['content-type']) reply.header('Content-Type',result.headers['content-type']);
      return reply.code(result.statusCode).send(result.rawPayload);
    }
    if(request.method==='GET' && !path.startsWith('/admin/session') && !path.startsWith('/admin/api')) return staticPage(path,reply);
    return reply.code(404).send({error:'not_found'});
  }
  app.all('/admin',{bodyLimit:7*1024*1024},handler);
  app.all('/admin/*',{bodyLimit:7*1024*1024},handler);
}
