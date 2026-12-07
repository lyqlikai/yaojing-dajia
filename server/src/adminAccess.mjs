import { createPublicKey, verify } from 'node:crypto';

const EMAILS = new Set(['yorkluo@gmail.com', 'lyqlikai@qq.com']);
export function adminConfig(input) {
  if (!input || !Object.values(input).some(Boolean)) return null;
  const { publicOrigin, teamDomain, audience } = input;
  if (typeof publicOrigin !== 'string' || !/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(publicOrigin)) throw new Error('ADMIN_PUBLIC_ORIGIN must be an exact HTTPS hostname origin');
  const url = new URL(publicOrigin);
  if (!url.hostname.includes('.') || /^\d+[.\d]*$/.test(url.hostname) || url.origin !== publicOrigin) throw new Error('Invalid admin origin');
  if (typeof teamDomain !== 'string' || !/^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.cloudflareaccess\.com$/.test(teamDomain)) throw new Error('CF_ACCESS_TEAM_DOMAIN must be an exact https://team.cloudflareaccess.com issuer');
  if (typeof audience !== 'string' || !audience || audience.length > 256 || /\s/.test(audience)) throw new Error('CF_ACCESS_AUD required');
  return { publicOrigin, host:url.host, teamDomain, audience };
}

// Fixed, configuration-validated endpoint: JWT jku/x5u are never followed.
export function accessVerifier(config, fetchKeys = fetch, clock = Date.now) {
  let keys = new Map(), expires = 0, refreshed = 0, pending;
  async function refresh() {
    if (pending) return pending;
    if (clock() - refreshed < 30000) return;
    refreshed = clock();
    pending = (async () => {
      const res = await fetchKeys(`${config.teamDomain}/cdn-cgi/access/certs`, { redirect:'error', signal:AbortSignal.timeout(5000) });
      if (!res.ok || Number(res.headers.get('content-length') || 0) > 65536) throw new Error('JWKS unavailable');
      const reader = res.body.getReader(); let size = 0; const chunks=[];
      try { while (true) { const {done,value}=await reader.read(); if(done) break; size+=value.length; if(size>65536) throw new Error('JWKS too large'); chunks.push(value); } } finally { await reader.cancel().catch(()=>{}); }
      const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Array.isArray(data.keys) || data.keys.length > 16) throw new Error('Invalid JWKS');
      const next = new Map();
      for (const jwk of data.keys) {
        if (jwk.kty !== 'RSA' || (jwk.alg && jwk.alg !== 'RS256') || (jwk.use && jwk.use !== 'sig') || typeof jwk.kid !== 'string' || jwk.kid.length > 256 || jwk.d || next.has(jwk.kid)) continue;
        const key = createPublicKey({key:jwk,format:'jwk'});
        if (key.asymmetricKeyDetails.modulusLength < 2048) continue;
        next.set(jwk.kid,key);
      }
      if (!next.size) throw new Error('Empty JWKS');
      keys=next; expires=clock()+300000;
    })();
    try { await pending; } finally { pending=null; }
  }
  return async token => {
    if (typeof token !== 'string' || token.length > 16384) throw new Error('Missing Access token');
    const parts=token.split('.');
    if (parts.length!==3 || parts.some(p=>!p || !/^[A-Za-z0-9_-]+$/.test(p))) throw new Error('Invalid JWT');
    const header=JSON.parse(Buffer.from(parts[0],'base64url')); const claims=JSON.parse(Buffer.from(parts[1],'base64url'));
    if (header.alg!=='RS256' || typeof header.kid!=='string' || header.kid.length>256 || header.crit) throw new Error('Invalid algorithm');
    if (clock()>=expires || !keys.has(header.kid)) await refresh();
    const key=keys.get(header.kid);
    if (clock()>=expires || !key || !verify('RSA-SHA256',Buffer.from(parts.slice(0,2).join('.')),key,Buffer.from(parts[2],'base64url'))) throw new Error('Invalid signature');
    const now=clock()/1000;
    if (claims.iss!==config.teamDomain || !(claims.aud===config.audience || (Array.isArray(claims.aud) && claims.aud.includes(config.audience))) || !Number.isFinite(claims.exp) || claims.exp<=now || (claims.nbf!==undefined && (!Number.isFinite(claims.nbf) || claims.nbf>now)) || !EMAILS.has(claims.email) || typeof claims.sub!=='string' || !claims.sub || claims.sub.length>512) throw new Error('Invalid claims');
    return {email:claims.email,sub:claims.sub};
  };
}
