import {readFileSync,statSync,realpathSync} from 'node:fs';
import Database from '/opt/yaojing-dajia/current/node_modules/better-sqlite3/lib/index.js';
const root='/opt/yaojing-dajia';const result={checked_at_utc:new Date().toISOString(),release:realpathSync(root+'/current'),checks:[]};
for(const [path,status,body] of [['/healthz',200,{status:'ok'}],...['me','characters','llm-api-profiles','conversations','stats','media-configs'].map(p=>['/api/v1/'+p,401,{error:'unauthorized'}])]){const r=await fetch('http://127.0.0.1:3000'+path),actual=await r.json();result.checks.push({path,status:r.status,passed:r.status===status&&JSON.stringify(actual)===JSON.stringify(body)});}
const listening=l=>{const fields=l.trim().split(/\s+/);return fields[1]?.endsWith(':0BB8')&&fields[3]==='0A';};const sockets=readFileSync('/proc/net/tcp','utf8').split('\n').filter(listening).map(l=>l.trim().split(/\s+/)[1]);const ipv6=readFileSync('/proc/net/tcp6','utf8').split('\n').filter(listening);
result.loopback_only=sockets.length===1&&sockets[0]==='0100007F:0BB8'&&ipv6.length===0;
result.secret_modes=Object.fromEntries(['secrets','backups','secrets/master-key','secrets/setup-token','secrets/cloudflare-tunnel-token','backups/master-key'].map(p=>[p,(statSync(root+'/'+p).mode&0o777).toString(8)]));
result.master_key_backup_matches=readFileSync(root+'/secrets/master-key').equals(readFileSync(root+'/backups/master-key'));
const db=new Database(root+'/data/yaojing.sqlite3',{readonly:true});result.owner_user_count=db.prepare('SELECT count(*) AS n FROM users').get().n;db.close();
const lines=readFileSync(root+'/logs/tunnel.log','utf8').split('\n'),line=lines.filter(l=>l.includes('Updated to new configuration')).at(-1);const match=line?.match(/config=("(?:\\.|[^"\\])*") version=/);const config=match?JSON.parse(JSON.parse(match[1])):null;result.ingress=config?.ingress;result.ingress_matches=JSON.stringify(config?.ingress?.map(({hostname,service})=>({...(hostname?{hostname}:{}),service})))===JSON.stringify([{hostname:'chat.mfpf.kdns.fr',service:'http://127.0.0.1:3000'},{service:'http_status:404'}]);
result.tunnel_readiness_status=(await fetch('http://127.0.0.1:20241/ready')).status;
result.state=JSON.parse(readFileSync(root+'/run/state.json','utf8'));
result.complete=result.checks.every(c=>c.passed)&&result.loopback_only&&result.master_key_backup_matches&&result.owner_user_count===0&&result.ingress_matches&&result.tunnel_readiness_status===200&&Object.entries(result.secret_modes).every(([p,m])=>m===(p.includes('/')?'600':'700'));
console.log(JSON.stringify(result,null,2));if(!result.complete)process.exitCode=1;
