import { chownSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { openDb } from './db.ts';
import { Dinner } from './dinner.ts';
import { createApp, VERSION } from './server.ts';

const dataDir = process.env.DATA_DIR ?? join(import.meta.dirname, '..', 'data');
mkdirSync(dataDir, { recursive: true });

// In the container we start as root only to hand the data folder (a fresh bind mount is root's)
// to the app user, then drop to it before touching the database.
if (process.getuid?.() === 0 && process.env.RUN_AS_UID) {
  const uid = Number(process.env.RUN_AS_UID);
  for (const p of [dataDir, ...readdirSync(dataDir).map(f => join(dataDir, f))]) chownSync(p, uid, uid);
  process.setgid!(uid);
  process.setuid!(uid);
}
const dinner = new Dinner(openDb(join(dataDir, 'dinner.db')));
const app = createApp(dinner, { publicUrl: process.env.PUBLIC_URL || undefined });

const tick = () => { try { dinner.tick(); } catch (e) { console.error('tick failed', e); } };
tick();
setInterval(tick, 60_000);

const port = Number(process.env.PORT ?? 8080);
const hostname = process.env.HOST ?? '0.0.0.0';
serve({ fetch: app.fetch, port, hostname }, () =>
  console.log(`dinner-vote v${VERSION} on http://${hostname}:${port} (TZ ${Intl.DateTimeFormat().resolvedOptions().timeZone}, data ${dataDir})`));
