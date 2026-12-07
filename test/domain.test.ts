import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, daysBetween, upcomingWeekStart, voteClosesAt, voteOpensAt, weekStartOf, DEFAULT_SCHEDULE } from '../src/domain/calendar.ts';
import { buildBallot, DEFAULT_BALLOT, type MealStat } from '../src/domain/ballot.ts';
import { proposePlan, rank } from '../src/domain/ranking.ts';
import { isFavourite, libraryFlags, type LibraryStat } from '../src/domain/library.ts';

test('calendar: weeks start on Monday and voting runs Thu 18:00 → Sun 12:00 before it', () => {
  assert.equal(weekStartOf('2026-12-06'), '2026-11-30'); // Sunday → previous Monday
  assert.equal(weekStartOf('2026-12-07'), '2026-12-07');
  assert.equal(upcomingWeekStart(new Date(2026, 11, 6, 19)), '2026-12-07'); // Sun evening
  assert.equal(upcomingWeekStart(new Date(2026, 11, 7, 9)), '2026-12-14'); // Monday → next week
  const open = voteOpensAt('2026-12-14', DEFAULT_SCHEDULE);
  const close = voteClosesAt('2026-12-14', DEFAULT_SCHEDULE);
  assert.deepEqual([open.getDate(), open.getHours()], [10, 18]);
  assert.deepEqual([close.getDate(), close.getHours()], [13, 12]);
  assert.equal(daysBetween('2026-03-01', '2026-03-15'), 14); // across the DST change
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
});

const meal = (id: number, o: Partial<MealStat> = {}): MealStat =>
  ({ id, daysSince: 30, timesEaten: 5, avg: 2, pinnedBy: null, ...o });

test('ballot: mixes pins, forgotten favourites, favourites and one new meal', () => {
  const meals = [
    meal(1, { avg: 2.9, daysSince: 25 }), meal(2, { avg: 2.8, daysSince: 30 }), meal(3, { avg: 1.0, daysSince: 40 }),
    meal(4, { avg: 2.5, daysSince: 100 }), meal(5, { avg: 2.2, daysSince: 70 }), meal(6, { avg: 0.5, daysSince: 90 }),
    meal(7, { timesEaten: 0, daysSince: null, avg: null }), meal(8, { timesEaten: 0, daysSince: null, avg: null }),
    meal(9, { pinnedBy: 42, avg: 0.2, daysSince: 3 }), // pinned beats "recently eaten"
    meal(10, { avg: 3, daysSince: 5 }), // eaten 5 days ago: left out while there's enough else
  ];
  const b = buildBallot(meals, { ...DEFAULT_BALLOT, size: 7, fav: 2, forgot: 2, fresh: 1 }, 1);
  const reason = Object.fromEntries(b.map(i => [i.mealId, i.reason]));
  assert.equal(b.length, 7);
  assert.equal(reason[9], 'pick');
  assert.equal(b.find(i => i.mealId === 9)!.pickedBy, 42);
  assert.equal(reason[4], 'forgot');
  assert.equal(reason[5], 'forgot');
  assert.equal(reason[6], undefined, 'disliked meals are not "forgotten favourites"');
  assert.equal(reason[1], 'fav');
  assert.equal(reason[2], 'fav');
  assert.equal(b.filter(i => i.reason === 'new').length >= 1, true);
  assert.equal(reason[10], undefined);
});

test('ballot: a brand-new library (no history) still fills the ballot with new meals', () => {
  const meals = Array.from({ length: 12 }, (_, i) => meal(i + 1, { timesEaten: 0, daysSince: null, avg: null }));
  const b = buildBallot(meals, DEFAULT_BALLOT, 3);
  assert.equal(b.length, 10);
  assert.ok(b.every(i => i.reason === 'new'));
  assert.notDeepEqual(b.map(i => i.mealId), buildBallot(meals, DEFAULT_BALLOT, 4).map(i => i.mealId), 'rotates by week');
});

test('ballot: a small library falls back to recently eaten meals rather than a short ballot', () => {
  const b = buildBallot([meal(1, { daysSince: 2 }), meal(2, { daysSince: 3 })], DEFAULT_BALLOT, 1);
  assert.deepEqual(b.map(i => i.mealId).sort(), [1, 2]);
});

test('ranking: by average, Nope is a 0 not a veto, partial voting does not inflate', () => {
  const items = [1, 2, 3, 4].map(mealId => ({ mealId, daysSince: mealId * 10 }));
  const votes = [
    { mealId: 1, rating: 3 }, { mealId: 1, rating: 3 }, { mealId: 1, rating: 0 }, // avg 2, one nope
    { mealId: 2, rating: 2 }, { mealId: 2, rating: 2 }, { mealId: 2, rating: 2 }, // avg 2, more ratings? same count
    { mealId: 3, rating: 3 }, // avg 3 from one person
  ];
  const r = rank(items, votes);
  assert.deepEqual(r.map(x => x.mealId), [3, 2, 1, 4]); // 2 beats 1 on tie → longer since eaten
  assert.equal(r.find(x => x.mealId === 1)!.nopes, 1);
  assert.equal(r.at(-1)!.avg, null);
  assert.deepEqual(proposePlan(r, [4, 0, 2]), [{ day: 0, mealId: 3 }, { day: 2, mealId: 2 }, { day: 4, mealId: 1 }]);
});

test('library: favourites need to have been eaten and average Yes; forgotten matches the ballot rule', () => {
  const s = (id: number, name: string, o: Partial<LibraryStat>): LibraryStat => ({ id, name, daysSince: 30, timesEaten: 3, avg: 2, ...o });
  const flags = libraryFlags([
    s(1, 'Tacos', { avg: 2.5 }),
    s(2, 'Chili', { avg: 2.9 }),
    s(3, 'Sushi', { timesEaten: 0, daysSince: null, avg: 3 }), // rated well on a ballot, never eaten: not a favourite yet
    s(4, 'Liver', { avg: 1.9 }),
    s(5, 'Pizza', { avg: 2.5, daysSince: 70 }), // tie with Tacos on avg: by name
    s(6, 'Stew', { avg: null, daysSince: 90 }), // never rated counts as 1.5: still forgotten
    s(7, 'Okra', { avg: 1.2, daysSince: 90 }),
  ], DEFAULT_BALLOT);
  const favs = [...flags].filter(([, f]) => f.favourite).sort((a, b) => a[1].favRank! - b[1].favRank!).map(([id]) => id);
  assert.deepEqual(favs, [2, 5, 1]);
  assert.equal(flags.get(3)!.favourite, false);
  assert.deepEqual([...flags].filter(([, f]) => f.forgotten).map(([id]) => id), [5, 6]);
  assert.equal(isFavourite({ id: 9, name: 'x', daysSince: 1, timesEaten: 1, avg: 2 }), true);
});
