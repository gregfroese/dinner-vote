import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import QRCode from 'qrcode';
import { AppError, Dinner, type Person } from './dinner.ts';

const COOKIE = 'dinner_session';
const ROOT = join(import.meta.dirname, '..');
const PUBLIC = join(ROOT, 'public');
/** The app's version, from package.json: shown in each page's footer and in /api/status. */
export const VERSION: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const VENDOR: Record<string, string> = {
  'preact.mjs': 'node_modules/preact/dist/preact.mjs',
  'hooks.mjs': 'node_modules/preact/hooks/dist/hooks.mjs',
  'htm.mjs': 'node_modules/htm/dist/htm.module.js',
};
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

type Env = { Variables: { person: Person } };
export type ServerOptions = { publicUrl?: string };

export function createApp(dinner: Dinner, opts: ServerOptions = {}) {
  const app = new Hono<Env>();
  const baseUrl = (c: Context) => (opts.publicUrl ?? new URL(c.req.url).origin).replace(/\/$/, '');
  const secure = (c: Context) => baseUrl(c).startsWith('https:');
  const signIn = (c: Context, session: string) =>
    setCookie(c, COOKIE, session, { httpOnly: true, sameSite: 'Lax', secure: secure(c), path: '/', maxAge: 400 * 86400 });
  const id = (c: Context, name = 'id') => {
    const n = Number(c.req.param(name));
    if (!Number.isInteger(n)) throw new AppError(400, `Bad ${name}`);
    return n;
  };
  const body = async (c: Context) => (await c.req.json().catch(() => ({}))) as any;
  const ok = (c: Context) => c.json({ ok: true });

  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: err.message }, err.status as 400);
    console.error(err);
    return c.json({ error: 'Something went wrong' }, 500);
  });

  /* ---------- static ---------- */
  const file = async (c: Context, path: string, cache = 'no-cache') => {
    try {
      return c.body(await readFile(path), 200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': cache });
    } catch { return c.notFound(); }
  };
  // The pages carry the version: in a footer, and on their script and style links so a phone
  // fetches the new code after a release instead of reusing what it has.
  const page = async (c: Context, name: string) => {
    const src = await readFile(join(PUBLIC, name), 'utf8');
    const out = src.replace(/(href|src)="(\/static\/[^"?]+\.(?:js|css))"/g, `$1="$2?v=${VERSION}"`)
      .replace('</body>', `<footer class="ver">Dinner vote v${VERSION}</footer>\n</body>`);
    return c.html(out, 200, { 'cache-control': 'no-cache' });
  };
  app.get('/', c => page(c, 'index.html'));
  app.get('/admin', c => page(c, 'admin.html'));
  app.get('/vendor/:name', c => (VENDOR[c.req.param('name')] ? file(c, join(ROOT, VENDOR[c.req.param('name')]), 'max-age=86400') : c.notFound()));
  app.get('/static/*', c => {
    const rel = normalize(c.req.path.slice('/static/'.length));
    if (rel.startsWith('..')) return c.notFound();
    return file(c, join(PUBLIC, rel));
  });

  // The shared "scan to vote" code, for the fridge sign and the Home Assistant wall pane.
  app.get('/qr.svg', async c => {
    const svg = await QRCode.toString(`${baseUrl(c)}/`, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    return c.body(svg, 200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=3600' });
  });

  /* ---------- identity ---------- */
  app.get('/join/:token', c => {
    const r = dinner.join(c.req.param('token'));
    if (!r) return c.redirect('/?card=invalid');
    signIn(c, r.session);
    return c.redirect('/');
  });

  app.get('/api/status', c => c.json({ setUp: dinner.hasPeople(), version: VERSION }));

  app.post('/api/setup', async c => {
    const b = await body(c);
    const r = dinner.setup(b.name, b.avatar);
    signIn(c, r.session);
    return c.json(r.person);
  });

  app.use('/api/me', auth);
  app.use('/api/votes', auth);
  app.use('/api/admin/*', auth, parentOnly);
  app.use('/admin/*', auth, parentOnly);

  async function auth(c: Context<Env>, next: () => Promise<void>) {
    const person = dinner.personForSession(getCookie(c, COOKIE));
    if (!person) return c.json({ error: 'Scan your QR card to sign in' }, 401);
    c.set('person', person);
    await next();
  }
  async function parentOnly(c: Context<Env>, next: () => Promise<void>) {
    if (!c.get('person').isParent) return c.json({ error: 'Parents only' }, 403);
    await next();
  }

  /* ---------- family member ---------- */
  app.get('/api/me', c => c.json({ person: c.get('person'), ...dinner.meView(c.get('person').id) }));
  app.put('/api/votes', async c => {
    const b = await body(c);
    dinner.vote(c.get('person').id, Number(b.mealId), b.rating);
    return ok(c);
  });

  /* ---------- PROTOTYPE (branch prototype/suggestions, never merge): library + suggestions, in memory only ---------- */
  type Sug = { id: number; by: number; byName: string; name: string; emoji: string; note: string; status: 'waiting' | 'added' | 'declined';
    reason?: string; ballot?: boolean; at: string; decidedAt?: string; restoreOf?: number };
  let sugs: Sug[] = [];
  let sugId = 1;
  const seed = () => {
    const ppl = dinner.people();
    const who = (n: string) => ppl.find(p => p.name === n);
    const ava = who('Ava'), leo = who('Leo');
    sugs = [];
    sugId = 1;
    const day = (d: number) => new Date(Date.now() - d * 86400e3).toISOString();
    if (ava && !dinner.meals({ includeArchived: true }).some(m => m.name === 'Breakfast burritos')) {
      const mid = dinner.addMeal({ name: 'Breakfast burritos', emoji: '🌯' }); // the seeded "added" idea really is in the library
      dinner.updateMeal(mid, { pinnedBy: ava.id });
    }
    if (ava) sugs.push(
      { id: sugId++, by: ava.id, byName: ava.name, name: 'Breakfast burritos', emoji: '🌯', note: 'The ones from the camping trip!', status: 'added', ballot: true, at: day(6), decidedAt: day(5) },
      { id: sugId++, by: ava.id, byName: ava.name, name: 'Ice cream for dinner', emoji: '🍨', note: '', status: 'declined', reason: 'Nice try 😄 Maybe for dessert on Friday.', at: day(4), decidedAt: day(4) },
      { id: sugId++, by: ava.id, byName: ava.name, name: 'Dumplings', emoji: '🥟', note: 'Like at Lily\'s house', status: 'waiting', at: day(1) });
    if (leo) sugs.push(
      { id: sugId++, by: leo.id, byName: leo.name, name: 'chikin nugets', emoji: '🍗', note: '', status: 'waiting', at: day(2) },
      { id: sugId++, by: leo.id, byName: leo.name, name: 'Beef stroganoff', emoji: '🍲', note: 'grandma makes it', status: 'waiting', at: day(0.2) });
  };
  seed();
  // Kids get filter flags and an order, never the ratings themselves. PROTOTYPE: the demo has no past weeks, so the
  // open vote's averages stand in for history where a meal has none.
  const libFor = () => {
    const open = new Map<number, number | null>((dinner.adminView().upcoming?.results ?? []).map((r: any) => [r.mealId, r.avg]));
    const rows = dinner.meals({ includeArchived: true }).map(m => {
      const daysSince = m.lastEaten ? Math.round((Date.now() - new Date(m.lastEaten + 'T12:00').getTime()) / 86400e3) : null;
      const avg = m.avg ?? open.get(m.id) ?? null;
      return {
        id: m.id, name: m.name, emoji: m.emoji, archived: m.archived, daysSince, avg,
        addedBy: sugs.find(x => x.status === 'added' && x.name.toLowerCase() === m.name.toLowerCase())?.byName ?? null,
        fav: avg !== null && avg >= 2,
        forgotten: m.timesEaten > 0 && daysSince !== null && daysSince >= 56 && (avg ?? 1.5) >= 1.5,
      };
    });
    const favOrder = rows.filter(r => r.fav).sort((a, b) => b.avg! - a.avg!).map(r => r.id);
    return rows.map(({ avg, ...r }) => ({ ...r, favRank: r.fav ? favOrder.indexOf(r.id) : null }));
  };
  app.use('/api/proto/*', auth);
  app.get('/api/proto/library', c => {
    const all = libFor();
    // Kids see what's in the library (no ratings); archived names come along only for "already in the library" hints.
    return c.json({ meals: all.filter(m => !m.archived), archived: all.filter(m => m.archived).map(({ id, name, emoji }) => ({ id, name, emoji })) });
  });
  app.get('/api/proto/suggestions', c => {
    const me = c.get('person');
    return c.json({ mine: sugs.filter(x => x.by === me.id).reverse(), waiting: me.isParent ? sugs.filter(x => x.status === 'waiting') : [],
      waitingCount: sugs.filter(x => x.status === 'waiting').length, limit: 3 });
  });
  app.post('/api/proto/suggestions', async c => {
    const me = c.get('person');
    const b = await body(c);
    const name = String(b.name ?? '').trim();
    if (!name) throw new AppError(400, 'Give it a name');
    if (!me.isParent && sugs.filter(x => x.by === me.id && x.status === 'waiting').length >= 3) {
      throw new AppError(400, 'You have 3 ideas waiting. Wait for a parent to look at them first.');
    }
    const s: Sug = { id: sugId++, by: me.id, byName: me.name, name, emoji: b.emoji || '🍽️', note: String(b.note ?? '').trim(),
      status: me.isParent ? 'added' : 'waiting', at: new Date().toISOString() };
    sugs.push(s);
    if (me.isParent) dinner.addMeal({ name: s.name, emoji: s.emoji }); // a parent's idea goes straight in
    return c.json(s);
  });
  app.post('/api/proto/suggestions/:id/:action{add|add-ballot|restore|decline}', async c => {
    if (!c.get('person').isParent) return c.json({ error: 'Parents only' }, 403);
    const s = sugs.find(x => x.id === id(c)) ?? fail404();
    const b = await body(c);
    const action = c.req.param('action');
    s.decidedAt = new Date().toISOString();
    if (action === 'decline') { s.status = 'declined'; s.reason = String(b.reason ?? '').trim() || undefined; return ok(c); }
    s.name = String(b.name ?? s.name).trim() || s.name;
    s.emoji = b.emoji || s.emoji;
    s.status = 'added';
    s.ballot = action === 'add-ballot' || !!b.ballot;
    // PROTOTYPE: adding/restoring really changes the demo library so the screens show it.
    const mealId = action === 'restore' && b.mealId ? Number(b.mealId) : dinner.addMeal({ name: s.name, emoji: s.emoji });
    if (action === 'restore') dinner.updateMeal(mealId, { archived: false });
    if (s.ballot) dinner.updateMeal(mealId, { pinnedBy: s.by } as any); // on the next ballot as "<kid>'s pick"
    return ok(c);
  });
  app.get('/api/proto/who', c => c.json(dinner.people().filter(p => ['Ava', 'Leo', 'Mom'].includes(p.name))
    .map(p => ({ name: p.name, avatar: p.avatar, join: `/join/${p.cardToken}${p.isParent ? '' : '#library'}` }))));
  app.post('/api/proto/reset', c => { seed(); return ok(c); });
  function fail404(): never { throw new AppError(404, 'No such suggestion'); }

  /* ---------- parents ---------- */
  app.get('/api/admin/overview', c => c.json(dinner.adminView()));
  app.post('/api/admin/weeks/open', c => c.json({ weekId: dinner.openVotingNow() }));
  app.post('/api/admin/weeks/:id/:action{close|reopen|lock|unlock|suggest|rebuild}', c => {
    const w = id(c);
    const actions = {
      close: () => dinner.closeVoting(w), reopen: () => dinner.reopenVoting(w), lock: () => dinner.lock(w),
      unlock: () => dinner.unlock(w), suggest: () => dinner.suggestPlan(w), rebuild: () => dinner.rebuildBallot(w),
    };
    actions[c.req.param('action') as keyof typeof actions]();
    return ok(c);
  });
  app.post('/api/admin/weeks/:id/ballot', async c => {
    dinner.addToBallot(id(c), Number((await body(c)).mealId), c.get('person').id);
    return ok(c);
  });
  app.delete('/api/admin/weeks/:id/ballot/:mealId', c => { dinner.removeFromBallot(id(c), id(c, 'mealId')); return ok(c); });
  app.put('/api/admin/weeks/:id/plan', async c => {
    const items = (await body(c)).items;
    if (!Array.isArray(items)) throw new AppError(400, 'items must be a list');
    dinner.setPlan(id(c), items.map((i: any) => ({ day: Number(i.day), mealId: Number(i.mealId) })));
    return ok(c);
  });
  app.put('/api/admin/weeks/:id/nights/:day', async c => {
    dinner.markNight(id(c), id(c, 'day'), (await body(c)).status ?? null);
    return ok(c);
  });

  app.get('/api/admin/meals', c => c.json(dinner.meals({ includeArchived: true })));
  app.post('/api/admin/meals', async c => c.json({ id: dinner.addMeal(await body(c)) }));
  app.patch('/api/admin/meals/:id', async c => {
    const b = await body(c);
    if (b.pin !== undefined) b.pinnedBy = b.pin ? c.get('person').id : null;
    dinner.updateMeal(id(c), b);
    return ok(c);
  });
  app.post('/api/admin/meals/:id/eaten', async c => { dinner.logEaten(id(c), (await body(c)).date); return ok(c); });

  app.get('/api/admin/people', c => c.json(dinner.people().map(({ cardToken, ...p }) => p)));
  app.post('/api/admin/people', async c => c.json(dinner.addPerson(await body(c))));
  app.patch('/api/admin/people/:id', async c => { dinner.updatePerson(id(c), await body(c)); return ok(c); });
  app.delete('/api/admin/people/:id', c => {
    if (id(c) === c.get('person').id) throw new AppError(400, "You can't remove yourself");
    dinner.removePerson(id(c));
    return ok(c);
  });
  app.get('/api/admin/people/:id/link', c => c.json({ url: `${baseUrl(c)}/join/${dinner.cardToken(id(c))}` }));
  app.post('/api/admin/people/:id/new-card', c => { dinner.newCard(id(c)); return ok(c); });

  app.get('/api/admin/settings', c => c.json({ ...dinner.settings(), summaryUrl: `${baseUrl(c)}/api/ha/summary` }));
  app.put('/api/admin/settings', async c => c.json(dinner.updateSettings(await body(c))));

  /* ---------- printable QR cards ---------- */
  app.get('/admin/cards', async c => {
    const only = c.req.query('person');
    const people = dinner.people().filter(p => !only || String(p.id) === only);
    const qr = (url: string) => QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    const cards = await Promise.all(people.map(async p => `
      <div class="card"><div class="who">${esc(p.avatar)} ${esc(p.name)}</div>${await qr(`${baseUrl(c)}/join/${p.cardToken}`)}
      <p>Your dinner-vote card. Scan it once with your phone. After that, just use the fridge code.</p><small>Keep it to yourself: it signs in as you.</small></div>`));
    const fridge = only ? '' : `<div class="card fridge"><div class="who">🍽️ Dinner vote</div>${await qr(`${baseUrl(c)}/`)}
      <p>Scan to vote for this week's dinners.</p><small>First time on this phone? Scan your own card first.</small></div>`;
    return c.html(`<!doctype html><html><head><meta charset="utf-8"><title>QR cards</title><style>
      body{font-family:system-ui,sans-serif;margin:16px;color:#2b2420}
      .bar{margin-bottom:16px}.bar button{font:inherit;padding:8px 14px;border-radius:10px;border:0;background:#e2673a;color:#fff}
      .grid{display:flex;flex-wrap:wrap;gap:12px}
      .card{width:3.4in;border:1.5px dashed #bbb;border-radius:14px;padding:14px;text-align:center;break-inside:avoid}
      .card svg{width:2.3in;height:2.3in}.who{font-size:24px;font-weight:700}.card p{margin:6px 0 2px;font-size:13px}.card small{color:#888;font-size:11px}
      .fridge{border-color:#e2673a}@media print{.bar{display:none}}
    </style></head><body><div class="bar"><button onclick="print()">Print</button> <a href="/admin#family">Back</a></div>
    <div class="grid">${fridge}${cards.join('')}</div></body></html>`);
  });

  /* ---------- Home Assistant ---------- */
  app.get('/api/ha/summary', c => {
    const given = Buffer.from((c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, ''));
    const want = Buffer.from(dinner.settings().haToken);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return c.json({ error: 'Bad token' }, 401);
    return c.json(dinner.haSummary());
  });

  return app;
}

const esc = (s: string) => s.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
