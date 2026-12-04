import {spawn} from 'node:child_process';
import {readFileSync,openSync,closeSync} from 'node:fs';
const root='/opt/yaojing-dajia', node=root+'/runtime/node/bin/node';process.umask(0o077);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function state(){try{return JSON.parse(readFileSync(root+'/run/state.json','utf8'));}catch{return null;}}
function alive(s){if(!s)return false;try{const args=readFileSync(`/proc/${s.supervisor}/cmdline`,'utf8').split('\0');return args.includes(root+'/bin/supervisor.mjs');}catch{return false;}}
const action=process.argv[2];let s=state();
if(action==='status'){console.log(JSON.stringify({running:alive(s),state:s},null,2));process.exit(alive(s)?0:1);}
if(action==='stop'){if(!alive(s)){console.log('Already stopped');process.exit(0);}process.kill(s.supervisor,'SIGTERM');for(let i=0;i<160;i++){await pause(100);if(!alive(s)){console.log('Stopped project supervisor and children');process.exit(0);}}throw new Error('Project stop timed out; inspect project state/logs');}
if(action!=='start')throw new Error('Usage: control.mjs start|stop|status');
if(alive(s)){console.log('Already running');process.exit(0);}
const fd=openSync(root+'/logs/supervisor.log','a',0o600);const c=spawn('/usr/bin/flock',['--nonblock','--no-fork',root+'/run/supervisor.lock',node,root+'/bin/supervisor.mjs'],{cwd:root,detached:true,stdio:['ignore',fd,fd]});closeSync(fd);c.unref();
for(let i=0;i<100;i++){await pause(100);s=state();if(alive(s)&&s.children.app?.pid&&s.children.tunnel?.pid){console.log('Started project supervisor '+s.supervisor);process.exit(0);}}throw new Error('Start failed; inspect project logs');
