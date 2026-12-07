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

test('family members browse the library and suggest meals; parents add, bring back or decline them', async () => {
  const { dinner, call, setNow } = setup(new Date(2026, 11, 2, 10)); // Wed Dec 2
  const mom = (await call('POST', '/api/setup', { body: { name: 'Mom', avatar: '👩' } })).cookie!;
  for (const name of ['Ava', 'Leo']) await call('POST', '/api/admin/people', { cookie: mom, body: { name } });
  const person = (n: string) => dinner.people().find(p => p.name === n)!;
  const ava = (await call('GET', `/join/${person('Ava').cardToken}`)).cookie!;
  const leo = (await call('GET', `/join/${person('Leo').cardToken}`)).cookie!;
  await call('POST', '/api/admin/meals', { cookie: mom, body: { name: 'Tacos', emoji: '🌮', lastEaten: '2026-11-20' } });
  const strog = (await call('POST', '/api/admin/meals', { cookie: mom, body: { name: 'Beef stroganoff', emoji: '🍲', lastEaten: '2026-03-01' } })).json.id;
  await call('PATCH', `/api/admin/meals/${strog}`, { cookie: mom, body: { archived: true } });

  // Everyone can browse: meals and when we last had them, never ratings; archived meals only as "resting" names.
  const lib = await call('GET', '/api/library', { cookie: ava });
  assert.equal(lib.status, 200);
  assert.deepEqual(lib.json.meals.map((m: any) => m.name), ['Tacos']);
  assert.deepEqual(lib.json.resting.map((m: any) => m.name), ['Beef stroganoff']);
  assert.equal(lib.json.meals[0].daysSince, 12);
  assert.doesNotMatch(JSON.stringify(lib.json), /avg|timesEaten|rating/, 'no ratings leave the server');
  assert.equal((await call('GET', '/api/library')).status, 401);

  // A kid can have three suggestions waiting; the fourth is refused.
  const sug = (cookie: string, body: object) => call('POST', '/api/suggestions', { cookie, body });
  assert.equal((await sug(ava, { name: 'chikin nugets', emoji: '🍗', note: 'like at school' })).status, 200);
  assert.equal((await sug(ava, { name: 'Dumplings' })).status, 200);
  assert.equal((await sug(ava, { name: 'stroganoff' })).status, 200);
  const fourth = await sug(ava, { name: 'Ice cream' });
  assert.equal(fourth.status, 400);
  assert.match(fourth.json.error, /3 ideas waiting/);
  assert.equal((await sug(ava, { name: '   ' })).status, 400);
  assert.equal((await sug(leo, { name: 'Pizza', emoji: 'pizza' })).status, 400, 'emoji is checked');
  let mine = (await call('GET', '/api/suggestions', { cookie: ava })).json;
  assert.equal(mine.limit, 3);
  assert.equal(mine.waiting, 3);
  assert.deepEqual(mine.mine.map((s: any) => [s.name, s.status]), [['stroganoff', 'waiting'], ['Dumplings', 'waiting'], ['chikin nugets', 'waiting']]);

  // A parent's own suggestion goes straight into the library, credited to them.
  const own = await sug(mom, { name: 'Fish tacos', emoji: '🐟' });
  assert.equal(own.json.status, 'added');
  assert.equal((await call('GET', '/api/library', { cookie: leo })).json.meals.find((m: any) => m.name === 'Fish tacos').suggestedBy, 'Mom');

  // Parents see the queue, oldest first; kids can't.
  assert.equal((await call('GET', '/api/admin/suggestions', { cookie: ava })).status, 403);
  const q = (await call('GET', '/api/admin/suggestions', { cookie: mom })).json;
  assert.deepEqual(q.waiting.map((s: any) => s.name), ['chikin nugets', 'Dumplings', 'stroganoff']);
  assert.equal(q.waiting[0].note, 'like at school');
  assert.equal(q.waiting[0].by.name, 'Ava');

  // Add, with the name fixed, and put it on the next ballot as Ava's pick.
  const [nuggets, dumplings, strogSug] = q.waiting.map((s: any) => s.id);
  assert.equal((await call('POST', `/api/admin/suggestions/${nuggets}/add`, { cookie: mom, body: { name: 'Chicken nuggets', emoji: '🍗', ballot: true } })).status, 200);
  assert.equal((await call('POST', `/api/admin/suggestions/${nuggets}/add`, { cookie: mom, body: {} })).status, 409, 'already decided');
  const added = (await call('GET', '/api/admin/meals', { cookie: mom })).json.find((m: any) => m.name === 'Chicken nuggets');
  assert.equal(added.pinnedBy, person('Ava').id);
  const libNow = (await call('GET', '/api/library', { cookie: ava })).json;
  assert.equal(libNow.meals.find((m: any) => m.name === 'Chicken nuggets').suggestedBy, 'Ava');

  // Bring back the archived meal instead of adding a second one.
  assert.equal((await call('POST', `/api/admin/suggestions/${strogSug}/restore`, { cookie: mom, body: { mealId: strog } })).status, 200);
  const meals = (await call('GET', '/api/admin/meals', { cookie: mom })).json;
  assert.equal(meals.filter((m: any) => /stroganoff/i.test(m.name)).length, 1);
  assert.equal(meals.find((m: any) => m.id === strog).archived, false);

  // Decline with a reason only Ava sees.
  await sug(leo, { name: 'Candy' });
  assert.equal((await call('POST', `/api/admin/suggestions/${dumplings}/decline`, { cookie: mom, body: { reason: 'Maybe next month' } })).status, 200);
  mine = (await call('GET', '/api/suggestions', { cookie: ava })).json;
  assert.deepEqual(mine.mine.map((s: any) => [s.name, s.status]),
    [['Beef stroganoff', 'added'], ['Dumplings', 'declined'], ['Chicken nuggets', 'added']], 'newest first; shown as the meal it became');
  assert.equal(mine.mine.find((s: any) => s.status === 'declined').reason, 'Maybe next month');
  assert.equal(mine.mine.find((s: any) => s.name === 'Chicken nuggets').onBallot, true);
  assert.doesNotMatch(JSON.stringify((await call('GET', '/api/suggestions', { cookie: leo })).json), /Maybe next month/);
  assert.equal(mine.waiting, 1, "Leo's candy is still waiting");
  assert.equal((await sug(ava, { name: 'Ice cream' })).status, 200, 'room again once a parent has looked');

  // Home Assistant can nudge a parent.
  const ha = (await call('GET', '/api/ha/summary', { auth: `Bearer ${dinner.settings().haToken}` })).json;
  assert.equal(ha.suggestions_waiting, 2);

  // The next ballot carries Ava's idea as her pick.
  setNow(new Date(2026, 11, 3, 18, 1)); // Thu, just after voting opens on the default schedule
  await call('POST', '/api/admin/weeks/open', { cookie: mom });
  const item = (await call('GET', '/api/me', { cookie: ava })).json.vote.items.find((i: any) => i.meal.name === 'Chicken nuggets');
  assert.equal(item.reason, 'pick');
  assert.equal(item.pickedBy, 'Ava');

  // Removing someone drops their waiting suggestions; meals added from them stay, without the credit.
  await call('DELETE', `/api/admin/people/${person('Ava').id}`, { cookie: mom });
  assert.deepEqual((await call('GET', '/api/admin/suggestions', { cookie: mom })).json.waiting.map((s: any) => s.name), ['Candy']);
  const kept = (await call('GET', '/api/library', { cookie: leo })).json.meals.find((m: any) => m.name === 'Chicken nuggets');
  assert.equal(kept.suggestedBy, null);
});

test('a reset ballot never keeps the old plan: closing voting plans the winners of the votes that count', async () => {
  const { call } = setup(new Date(2026, 11, 3, 19)); // Thu evening
  const mom = (await call('POST', '/api/setup', { body: { name: 'Mom' } })).cookie!;
  await call('PUT', '/api/admin/settings', { cookie: mom, body: { nights: [0], ballot: { size: 2, fav: 0, forgot: 0, fresh: 2, recentDays: 14, favDays: 21, forgottenDays: 56 } } });
  const id = async (name: string) => (await call('POST', '/api/admin/meals', { cookie: mom, body: { name } })).json.id;
  const [soup, stew] = [await id('Soup'), await id('Stew')];
  const weekId = (await call('POST', '/api/admin/weeks/open', { cookie: mom })).json.weekId;
  const ballot = async () => (await call('GET', '/api/admin/overview', { cookie: mom })).json.upcoming;
  const rate = (mealId: number, rating: number) => call('PUT', '/api/votes', { cookie: mom, body: { mealId, rating } });

  // First round: Soup wins and is planned. Then the parent reopens and resets the ballot.
  await rate(soup, 3); await rate(stew, 0);
  await call('POST', `/api/admin/weeks/${weekId}/close`, { cookie: mom });
  assert.deepEqual((await ballot()).items.map((i: any) => i.meal.id), [soup]);
  await call('POST', `/api/admin/weeks/${weekId}/reopen`, { cookie: mom });
  for (const m of [soup, stew]) await call('PATCH', `/api/admin/meals/${m}`, { cookie: mom, body: { archived: true } });
  const [pie, curry] = [await id('Pie'), await id('Curry')];
  await call('POST', `/api/admin/weeks/${weekId}/rebuild`, { cookie: mom });
  assert.deepEqual((await ballot()).results.map((r: any) => r.mealId).sort(), [pie, curry].sort());
  assert.deepEqual((await ballot()).items, [], 'resetting the ballot drops the plan made from the old one');

  // Second round on the new ballot: Curry wins, so Curry is the plan, not last round's Soup.
  await rate(pie, 1); await rate(curry, 3);
  await call('POST', `/api/admin/weeks/${weekId}/close`, { cookie: mom });
  assert.deepEqual((await ballot()).items.map((i: any) => i.meal.id), [curry], 'the plan is the new winner');

  // A parent's edits after closing stay put; reopening and closing again plans from the votes afresh.
  await call('PUT', `/api/admin/weeks/${weekId}/plan`, { cookie: mom, body: { items: [{ day: 0, mealId: pie }] } });
  assert.deepEqual((await ballot()).items.map((i: any) => i.meal.id), [pie]);
  await call('POST', `/api/admin/weeks/${weekId}/reopen`, { cookie: mom });
  await rate(pie, 0);
  await call('POST', `/api/admin/weeks/${weekId}/close`, { cookie: mom });
  assert.deepEqual((await ballot()).items.map((i: any) => i.meal.id), [curry], 'closing again re-plans from the votes');
});
