import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from './app.mjs';
import { masterKeyFromEnvironment } from './security.mjs';

const dataDir = resolve(process.env.DATA_DIR ?? './data');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const masterKey = masterKeyFromEnvironment();
const setupToken = process.env.SETUP_TOKEN;
const app = await createApp({
  dbPath: resolve(dataDir, 'yaojing.sqlite3'),
  masterKey,
  setupToken,
  admin: {
    publicOrigin: process.env.ADMIN_PUBLIC_ORIGIN,
    teamDomain: process.env.CF_ACCESS_TEAM_DOMAIN,
    audience: process.env.CF_ACCESS_AUD,
  },
});
const host = process.env.BIND_HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
await app.listen({ host, port });
app.log.info?.(`Yaojing Dajia API listening on ${host}:${port}`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
