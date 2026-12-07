import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.ts';
import { Dinner, emojiOr } from '../src/dinner.ts';
// The picker's helpers run in the browser, but they're plain functions, so Node can test them too.
// @ts-ignore: a plain JS module served to the browser as-is
import { searchEmoji, guessFoodEmoji, isEmoji, firstEmoji } from '../public/emoji.js';

test('emoji: the server takes exactly one emoji, blank falls back, anything else is refused', () => {
  for (const ok of ['🌮', '🍽️', '👩‍🍳', '👍🏽', '🇨🇦', '1️⃣', ' 🐶 ']) assert.equal(emojiOr(ok, '?'), ok.trim(), ok);
  assert.equal(emojiOr(undefined, '🙂'), '🙂');
  assert.equal(emojiOr('  ', '🙂'), '🙂');
  for (const bad of ['taco', '🌮🌮', 'a🌮', '7', '<b>']) assert.throws(() => emojiOr(bad, '?'), /single emoji/, bad);
});

test('emoji: people and meals are validated, and an old stored value can be saved unchanged', () => {
  const dinner = new Dinner(openDb(':memory:'));
  const { person } = dinner.setup('Mom', '👩');
  assert.equal(person.avatar, '👩');
  assert.throws(() => dinner.addPerson({ name: 'Ava', avatar: 'Ava' }), /single emoji/);
  assert.equal(dinner.addPerson({ name: 'Ava' }).avatar, '🙂');
  const id = dinner.addMeal({ name: 'Tacos', emoji: '🌮' });
  assert.throws(() => dinner.updateMeal(id, { emoji: 'tacos' }), /single emoji/);
  // A value stored before validation existed doesn't block saving the meal's other fields.
  (dinner as any).db.prepare('update meals set emoji = ? where id = ?').run('taco', id);
  dinner.updateMeal(id, { emoji: 'taco', name: 'Beef tacos' });
  assert.equal(dinner.meals().find(m => m.id === id)!.name, 'Beef tacos');
});

test('emoji picker: search, the meal-name guess, and typed emoji', () => {
  assert.ok(searchEmoji('taco').some((i: any) => i.e === '🌮'));
  assert.ok(searchEmoji('Perogies').some((i: any) => i.e === '🥟'), 'plural and case forgiven');
  assert.ok(searchEmoji('dog').some((i: any) => i.e === '🐶'), 'search covers people and animals too');
  assert.deepEqual(searchEmoji('zzzz'), []);
  assert.equal(guessFoodEmoji('Beef tacos'), '🌮');
  assert.equal(guessFoodEmoji('Spaghetti bolognese'), '🍝');
  assert.equal(guessFoodEmoji('Perogies & sausage'), '🥟');
  assert.equal(guessFoodEmoji('Chicken curry'), '🍛');
  assert.equal(guessFoodEmoji('Mac & cheese'), '🧀');
  assert.equal(guessFoodEmoji('Grandma special'), null);
  assert.equal(isEmoji('👩‍🍳'), true);
  assert.equal(isEmoji('hi'), false);
  assert.equal(firstEmoji('yum 🍜!'), '🍜');
  assert.equal(firstEmoji('nothing'), null);
});
