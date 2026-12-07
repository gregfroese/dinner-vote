import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { openDb } from './db.ts';
import { Dinner } from './dinner.ts';
import { createApp } from './server.ts';

const dataDir = process.env.DATA_DIR ?? join(import.meta.dirname, '..', 'data');
mkdirSync(dataDir, { recursive: true });
const dinner = new Dinner(openDb(join(dataDir, 'dinner.db')));
const app = createApp(dinner, { publicUrl: process.env.PUBLIC_URL || undefined });

const tick = () => { try { dinner.tick(); } catch (e) { console.error('tick failed', e); } };
tick();
setInterval(tick, 60_000);

const port = Number(process.env.PORT ?? 8080);
const hostname = process.env.HOST ?? '0.0.0.0';
serve({ fetch: app.fetch, port, hostname }, () =>
  console.log(`dinner-vote on http://${hostname}:${port} (TZ ${Intl.DateTimeFormat().resolvedOptions().timeZone}, data ${dataDir})`));
