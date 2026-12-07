import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../src/db.ts';
import { Dinner } from '../src/dinner.ts';
import { createApp } from '../src/server.ts';

function setup(start: Date) {
  let now = start;
  const dinner = new Dinner(openDb(':memory:'), () => now);
  const app = createApp(dinner, { publicUrl: 'http://dinner.lan' });
  const call = async (method: string, path: string, opts: { cookie?: string; body?: unknown; auth?: string } = {}) => {
    const res = await app.request(path, {
      method,
      headers: {
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
        ...(opts.auth ? { authorization: opts.auth } : {}),
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const cookie = res.headers.get('set-cookie')?.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, cookie, location: res.headers.get('location'), json: type.includes('json') ? await res.json() as any : await res.text() };
  };
  return { dinner, call, setNow: (d: Date) => { now = d; } };
}

test('a whole week: setup → cards → schedule opens voting → swipe → close → plan → lock → eaten → HA', async () => {
  const { dinner, call, setNow } = setup(new Date(2026, 11, 2, 10)); // Wed Dec 2

  // First run: the first parent sets up and is signed in.
  const status = (await call('GET', '/api/status')).json;
  assert.equal(status.setUp, false);
  assert.equal(status.version, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  const home = (await call('GET', '/')).json as string;
  assert.ok(home.includes(`Dinner vote v${status.version}</footer>`), 'the page shows the version');
  assert.ok(home.includes(`/static/vote.js?v=${status.version}`), 'and asks for this version of the code');
  const mom = await call('POST', '/api/setup', { body: { name: 'Mom', avatar: '👩' } });
  assert.equal(mom.status, 200);
  const momCookie = mom.cookie!;
  assert.equal((await call('POST', '/api/setup', { body: { name: 'Again' } })).status, 409);

  // Family members get cards; scanning one signs that phone in.
  for (const name of ['Dad', 'Ava']) await call('POST', '/api/admin/people', { cookie: momCookie, body: { name, isParent: name === 'Dad' } });
  const ava = dinner.people().find(p => p.name === 'Ava')!;
  const join = await call('GET', `/join/${ava.cardToken}`);
  assert.equal(join.status, 302);
  const avaCookie = join.cookie!;
  assert.equal((await call('GET', '/api/me', { cookie: avaCookie })).json.person.name, 'Ava');
  assert.equal((await call('GET', '/api/admin/overview', { cookie: avaCookie })).status, 403, 'kids are not admins');
  assert.equal((await call('GET', '/join/not-a-card')).location, '/?card=invalid');
  assert.match((await call('GET', '/qr.svg')).json, /^<svg/, 'the shared vote code needs no sign-in');
  const cards = await call('GET', '/admin/cards', { cookie: momCookie });
  assert.match(cards.json, /<svg/);

  // A parent can send someone their sign-in link instead of the card: same link the QR holds.
  const dad = dinner.people().find(p => p.name === 'Dad')!;
  const link = await call('GET', `/api/admin/people/${dad.id}/link`, { cookie: momCookie });
  assert.equal(link.json.url, `http://dinner.lan/join/${dad.cardToken}`);
  const dadJoin = await call('GET', new URL(link.json.url).pathname);
  assert.equal((await call('GET', '/api/me', { cookie: dadJoin.cookie })).json.person.name, 'Dad');
  assert.equal((await call('GET', `/api/admin/people/${dad.id}/link`, { cookie: avaCookie })).status, 403, 'kids cannot get links');
  assert.equal((await call('GET', '/api/admin/people/999/link', { cookie: momCookie })).status, 404);

  // Library, with some history so the ballot has favourites and forgotten ones.
  const names = ['Tacos', 'Pizza', 'Chili', 'Lasagna', 'Burgers', 'Ramen', 'Curry', 'Perogies'];
  for (const [i, name] of names.entries()) {
    await call('POST', '/api/admin/meals', { cookie: momCookie, body: { name, lastEaten: i < 6 ? `2026-${String(11 - i).padStart(2, '0')}-01` : null } });
  }

  // Schedule is off by default; turning it on opens voting at Thursday 18:00.
  dinner.tick();
  assert.equal((await call('GET', '/api/me', { cookie: avaCookie })).json.vote, null);
  await call('PUT', '/api/admin/settings', { cookie: momCookie, body: { scheduleEnabled: true, nights: [0, 1, 2], ballot: { size: 6 } } });
  setNow(new Date(2026, 11, 3, 18, 1)); // Thu 18:01
  dinner.tick();
  const me = (await call('GET', '/api/me', { cookie: avaCookie })).json;
  assert.equal(me.vote.start, '2026-12-07');
  assert.equal(me.vote.status, 'voting');
  assert.equal(me.vote.items.length, 6);

  // Ava and Mom swipe. Ratings are 0–3; anything else is rejected.
  const items = me.vote.items.map((i: any) => i.meal.id);
  for (const [i, mealId] of items.entries()) {
    assert.equal((await call('PUT', '/api/votes', { cookie: avaCookie, body: { mealId, rating: i === 0 ? 0 : 1 } })).status, 200);
    await call('PUT', '/api/votes', { cookie: momCookie, body: { mealId, rating: i === 0 ? 3 : 1 } });
  }
  assert.equal((await call('PUT', '/api/votes', { cookie: avaCookie, body: { mealId: items[0], rating: 7 } })).status, 400);

  // HA sees progress while voting is open.
  const token = dinner.settings().haToken;
  assert.equal((await call('GET', '/api/ha/summary', { auth: 'Bearer nope' })).status, 401);
  let ha = (await call('GET', '/api/ha/summary', { auth: `Bearer ${token}` })).json;
  assert.equal(ha.vote.state, 'voting');
  assert.equal(ha.vote.done, 2);
  assert.deepEqual(ha.vote.waiting_on, ['Dad']);
  assert.equal(ha.vote.percent, 67);
  const first = ha.vote.leaderboard.find((l: any) => l.nopes === 1);
  assert.ok(first, 'a Nope shows up as 🙅 info but does not veto');
  assert.ok(ha.vote.leaderboard.some((l: any) => l.in_plan));

  // Sunday noon: voting closes, a plan is suggested, Mom tweaks and locks it.
  setNow(new Date(2026, 11, 6, 12, 0));
  dinner.tick();
  assert.equal((await call('PUT', '/api/votes', { cookie: avaCookie, body: { mealId: items[1], rating: 1 } })).status, 409);
  let ov = (await call('GET', '/api/admin/overview', { cookie: momCookie })).json;
  assert.equal(ov.upcoming.status, 'closed');
  assert.equal(ov.upcoming.items.length, 3);
  assert.equal(ov.upcoming.items[0].meal.id, items[0], 'Nope (Ava) + Love it (Mom) = avg 1.5, beats all-Meh: Nope is not a veto');
  const weekId = ov.upcoming.weekId;
  const swapped = [...ov.upcoming.items].reverse().map((i: any, n: number) => ({ day: n, mealId: i.meal.id }));
  await call('PUT', `/api/admin/weeks/${weekId}/plan`, { cookie: momCookie, body: { items: swapped } });
  assert.equal((await call('POST', `/api/admin/weeks/${weekId}/lock`, { cookie: momCookie })).status, 200);
  assert.equal((await call('PUT', `/api/admin/weeks/${weekId}/plan`, { cookie: momCookie, body: { items: swapped } })).status, 409);

  // Tuesday: HA shows tonight; Monday gets marked eaten, which updates the library.
  setNow(new Date(2026, 11, 8, 17));
  ha = (await call('GET', '/api/ha/summary', { auth: `Bearer ${token}` })).json;
  assert.equal(ha.tonight.meal, dinner.meals().find(m => m.id === swapped[1].mealId)!.name); // Tue = night 1
  assert.equal(ha.this_week.locked, true);
  await call('PUT', `/api/admin/weeks/${weekId}/nights/0`, { cookie: momCookie, body: { status: 'eaten' } });
  const meals = (await call('GET', '/api/admin/meals', { cookie: momCookie })).json;
  assert.equal(meals.find((m: any) => m.id === swapped[0].mealId).lastEaten, '2026-12-07');
  await call('PUT', `/api/admin/weeks/${weekId}/nights/0`, { cookie: momCookie, body: { status: 'skipped' } });
  const after = (await call('GET', '/api/admin/meals', { cookie: momCookie })).json;
  assert.notEqual(after.find((m: any) => m.id === swapped[0].mealId).lastEaten, '2026-12-07', 'skipping removes the eaten record');

  // Lost card: a new card signs the old phone out.
  await call('POST', `/api/admin/people/${ava.id}/new-card`, { cookie: momCookie });
  assert.equal((await call('GET', '/api/me', { cookie: avaCookie })).status, 401);
  assert.equal((await call('GET', `/join/${ava.cardToken}`)).location, '/?card=invalid');
});

test('parents can open voting early, edit the ballot, and a kid cannot be the last parent', async () => {
  const { dinner, call } = setup(new Date(2026, 11, 1, 9)); // Tue
  const mom = (await call('POST', '/api/setup', { body: { name: 'Mom' } })).cookie!;
  assert.equal((await call('POST', '/api/admin/weeks/open', { cookie: mom })).status, 400, 'needs meals');
  const a = (await call('POST', '/api/admin/meals', { cookie: mom, body: { name: 'Soup' } })).json.id;
  const weekId = (await call('POST', '/api/admin/weeks/open', { cookie: mom })).json.weekId;
  const closes = new Date((await call('GET', '/api/admin/overview', { cookie: mom })).json.upcoming.closesAt);
  assert.deepEqual([closes.getDate(), closes.getHours()], [6, 12], 'opened early: closes at the scheduled Sunday noon');
  const b = (await call('POST', '/api/admin/meals', { cookie: mom, body: { name: 'Stew' } })).json.id;
  await call('POST', `/api/admin/weeks/${weekId}/ballot`, { cookie: mom, body: { mealId: b } });
  let ov = (await call('GET', '/api/admin/overview', { cookie: mom })).json;
  assert.deepEqual(ov.upcoming.results.map((r: any) => r.mealId).sort(), [a, b].sort());
  assert.equal(ov.upcoming.results.find((r: any) => r.mealId === b).reason, 'pick');
  await call('DELETE', `/api/admin/weeks/${weekId}/ballot/${a}`, { cookie: mom });
  ov = (await call('GET', '/api/admin/overview', { cookie: mom })).json;
  assert.equal(ov.upcoming.results.length, 1);
  const me = dinner.people()[0];
  assert.equal((await call('PATCH', `/api/admin/people/${me.id}`, { cookie: mom, body: { isParent: false } })).status, 400);
});

test('opening late (Sunday evening) closes by Monday noon, not 24h later', async () => {
  const { call } = setup(new Date(2026, 11, 6, 19, 20)); // Sun 19:20
  const mom = (await call('POST', '/api/setup', { body: { name: 'Mom' } })).cookie!;
  await call('POST', '/api/admin/meals', { cookie: mom, body: { name: 'Soup' } });
  await call('POST', '/api/admin/weeks/open', { cookie: mom });
  const closes = new Date((await call('GET', '/api/admin/overview', { cookie: mom })).json.upcoming.closesAt);
  assert.deepEqual([closes.getDate(), closes.getHours()], [7, 12]);
});

test("this week's plan stays off next week's ballot even before anyone taps Eaten (unless skipped)", () => {
  let now = new Date(2026, 11, 3, 19); // Thu Dec 3
  const dinner = new Dinner(openDb(':memory:'), () => now);
  dinner.setup('Mom', '👩');
  const ids = Array.from({ length: 16 }, (_, i) => dinner.addMeal({ name: `Meal ${i}`, emoji: '🍲', lastEaten: '2026-08-01' }));
  dinner.addMeal({ name: 'Brand new', emoji: '🆕' });
  dinner.updateSettings({ ballot: { ...dinner.settings().ballot, size: 13 } });

  // This week (Mon Dec 7): five dinners planned and locked. Nobody taps Eaten; Friday is skipped.
  const thisWeek = dinner.openVotingNow();
  const brandNew = dinner.meals().find(m => m.name === 'Brand new')!.id;
  const plan = [ids[0], ids[1], ids[2], brandNew, ids[3]];
  dinner.setPlan(thisWeek, plan.map((mealId, day) => ({ day, mealId })));
  dinner.lock(thisWeek);
  dinner.markNight(thisWeek, 4, 'skipped');

  // Thursday of that week: next week's ballot is built before Thursday's and Friday's dinners.
  now = new Date(2026, 11, 10, 19);
  const next = dinner.openVotingNow();
  assert.notEqual(next, thisWeek);
  const ballot = new Set(dinner.adminView().upcoming!.results.map((r: any) => r.mealId));
  for (const m of [ids[0], ids[1], ids[2], brandNew]) assert.ok(!ballot.has(m), `planned meal ${m} left off`);
  assert.ok(ballot.has(ids[3]), 'the skipped night does not count as eaten');
  assert.equal(ballot.size, 13);
});
