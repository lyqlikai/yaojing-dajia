import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,renameSync,openSync,closeSync} from 'node:fs';
const root='/opt/yaojing-dajia', node=root+'/runtime/node/bin/node';
process.umask(0o077);
const children={}, timers={}, counts={app:0,tunnel:0}; let stopping=false;
const since=new Date().toISOString();
function save(){const state={supervisor:process.pid,since,updated:new Date().toISOString(),stopping,children:Object.fromEntries(Object.entries(children).map(([k,c])=>[k,{pid:c?.pid??null,restarts:counts[k]}]))};writeFileSync(root+'/run/state.json.tmp',JSON.stringify(state,null,2));renameSync(root+'/run/state.json.tmp',root+'/run/state.json');}
function launch(name){if(stopping)return;let cmd,args,env={...process.env};
if(name==='app'){cmd=node;args=[root+'/current/src/index.mjs'];env={...env,APP_MASTER_KEY:readFileSync(root+'/secrets/master-key','utf8').trim(),SETUP_TOKEN:readFileSync(root+'/secrets/setup-token','utf8').trim(),DATA_DIR:root+'/data',BIND_HOST:'127.0.0.1',PORT:'3000',NODE_ENV:'production'};}
else{cmd=root+'/bin/cloudflared';args=['tunnel','--no-autoupdate','--metrics','127.0.0.1:20241','--protocol','http2','run','--token-file',root+'/secrets/cloudflare-tunnel-token','c57a6569-f973-4cce-a0ab-90f33351ab31'];}
const fd=openSync(root+'/logs/'+name+'.log','a',0o600); const c=spawn(cmd,args,{cwd:root+'/current',env,stdio:['ignore',fd,fd]});closeSync(fd);children[name]=c;save();
c.on('error',e=>console.error(new Date().toISOString(),name,'spawn failed',e.code));
c.on('exit',(code,signal)=>{children[name]=null;save();console.log(new Date().toISOString(),name,'exit',code,signal);if(!stopping){counts[name]++;timers[name]=setTimeout(()=>launch(name),2000);}else if(Object.values(children).every(v=>!v)){save();process.exit(0);}});}
function stop(){if(stopping)return;stopping=true;for(const t of Object.values(timers))clearTimeout(t);save();for(const c of Object.values(children))if(c)c.kill('SIGTERM');setTimeout(()=>{for(const c of Object.values(children))if(c)c.kill('SIGKILL');process.exit(0);},12000).unref();if(Object.values(children).every(v=>!v))process.exit(0);}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
launch('app');launch('tunnel');setInterval(save,5000).unref();
