// The emoji picker for meals and people: a button that opens a sheet with tabs, keyword search,
// and a box for any emoji off the phone's keyboard. Emoji are kept to Unicode 14 or older so they
// show on every phone in the house.
import { useEffect, useRef, useState } from 'preact/hooks';
import { html } from './common.js';

// "emoji keyword keyword|…": keywords drive search and the meal-name guess.
const parse = s => s.split('|').map(x => { const [e, ...k] = x.trim().split(/\s+/); return { e, k: k.join(' ') }; });

const FOOD = [
  { name: 'Mains', icon: '🍽️', items: parse(`🍕 pizza|🍔 burger burgers hamburger cheeseburger sliders|🌭 hot dog hotdog sausage|🌮 taco tacos mexican|🌯 burrito burritos wrap wraps|🫔 tamale tamales enchilada enchiladas|🥙 pita gyro gyros shawarma souvlaki kebab donair|🧆 falafel|🥪 sandwich sandwiches sub subs grilled|🍗 chicken drumstick wings nuggets fried|🍖 ribs pork meat bone|🥩 steak beef roast|🥓 bacon|🍳 eggs egg fried breakfast-for-dinner|🥘 paella casserole skillet jambalaya|🍲 stew soup chili hotpot pot|🫕 fondue|🥗 salad|🥧 pie pot-pie shepherd tourtiere quiche|🧀 cheese mac macaroni|🍽️ dinner plate meal|🔥 bbq barbecue grill grilled|🥫 beans can canned`) },
  { name: 'Pasta & rice', icon: '🍝', items: parse(`🍝 spaghetti pasta bolognese lasagna lasagne alfredo carbonara penne|🍜 ramen noodles noodle pho udon soup|🍛 curry butter tikka masala dal|🍚 rice fried-rice bowl|🍙 onigiri rice-ball|🍣 sushi|🍱 bento|🥟 dumplings dumpling perogies perogy pierogi pierogies potstickers gyoza wontons|🥡 takeout chinese stir-fry stirfry chow mein|🥠 fortune cookie|🍤 shrimp tempura|🍢 skewer skewers oden|🫓 flatbread naan pita roti|🥣 bowl oatmeal porridge congee cereal`) },
  { name: 'Fish', icon: '🐟', items: parse(`🐟 fish salmon tilapia cod|🍥 fish-cake|🦐 shrimp prawn prawns|🦞 lobster|🦀 crab|🦑 squid calamari|🐙 octopus|🦪 oyster oysters mussels clams`) },
  { name: 'Breakfast & bread', icon: '🥞', items: parse(`🥞 pancakes pancake crepes|🧇 waffles waffle|🥚 egg eggs omelette frittata|🥐 croissant|🥯 bagel bagels|🍞 bread toast french-toast|🥖 baguette garlic-bread|🥨 pretzel|🧈 butter|🥓 bacon|🍯 honey`) },
  { name: 'Veg & sides', icon: '🥦', items: parse(`🥦 broccoli veggies vegetables|🥕 carrot carrots|🌽 corn|🥔 potato potatoes baked mashed|🍟 fries chips poutine|🍠 sweet-potato yam|🥬 greens lettuce cabbage|🥒 cucumber pickle|🫑 pepper peppers stuffed|🌶️ chili spicy hot|🍄 mushroom mushrooms|🧅 onion onions|🧄 garlic|🍅 tomato tomatoes|🍆 eggplant aubergine|🥑 avocado guacamole|🫘 beans lentils chickpeas|🥜 peanut peanuts|🫒 olive olives|🌰 chestnut nuts`) },
  { name: 'Fruit & treats', icon: '🍰', items: parse(`🍎 apple|🍓 strawberry strawberries|🍌 banana|🍍 pineapple hawaiian|🥭 mango|🍉 watermelon|🍇 grapes|🫐 blueberry blueberries|🍑 peach|🍒 cherry cherries|🍋 lemon|🥥 coconut|🥝 kiwi|🍰 cake|🎂 birthday|🧁 cupcake cupcakes|🍪 cookie cookies|🍩 donut donuts|🍦 ice-cream soft-serve|🍨 sundae|🍫 chocolate|🍮 pudding flan|🍿 popcorn movie|🍬 candy|🥤 drink pop soda|🧋 bubble-tea|☕ coffee|🍵 tea`) },
  { name: 'Other', icon: '🎲', items: parse(`🎲 surprise random wildcard|🏠 leftovers home|♻️ leftovers|❄️ freezer frozen|🚗 out takeout drive-thru|🎉 party|🏕️ camping campfire|🎄 christmas holiday|🦃 turkey thanksgiving|🍾 celebration|🧊 cold`) },
];

const PEOPLE = [
  { name: 'People', icon: '🧑', items: parse(`🧑 person adult|👩 woman mom|👨 man dad|🧔 beard dad|👱‍♀️ blonde woman|👱 blonde|👩‍🦰 red woman|👨‍🦰 red man|👩‍🦱 curly woman|👨‍🦱 curly man|👩‍🦳 grey woman|👨‍🦳 grey man|👨‍🦲 bald|🧓 older|👵 grandma granny nana|👴 grandpa papa|🧒 child kid|👧 girl|👦 boy|👶 baby|🧑‍🍳 cook chef|👩‍🍳 chef cook|👨‍🍳 chef cook|🧑‍💻 coder computer|🧑‍🎨 artist|🧑‍🚀 astronaut|🧑‍🔬 scientist|🧑‍🎤 singer|👸 princess|🤴 prince|🦸 hero superhero|🦹 villain|🧙 wizard|🧚 fairy|🧛 vampire|🧜 mermaid|🧝 elf|🥷 ninja|🕵️ detective|🤠 cowboy|🥳 party|😎 cool|🤓 nerd|🤖 robot|👽 alien|👻 ghost|🎃 pumpkin`) },
  { name: 'Animals', icon: '🐶', items: parse(`🐶 dog puppy|🐱 cat kitty|🐭 mouse|🐹 hamster|🐰 bunny rabbit|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger|🦁 lion|🐮 cow|🐷 pig|🐸 frog|🐵 monkey|🐔 chicken|🐧 penguin|🦉 owl|🦆 duck|🦅 eagle|🐺 wolf|🐴 horse|🦄 unicorn|🐝 bee|🦋 butterfly|🐢 turtle|🐍 snake|🐙 octopus|🦈 shark|🐬 dolphin|🐳 whale|🦖 dinosaur trex|🦕 dinosaur|🐉 dragon|🦒 giraffe|🦓 zebra|🦘 kangaroo|🦥 sloth|🦦 otter|🐿️ squirrel chipmunk|🦔 hedgehog|🦫 beaver`) },
  { name: 'Fun', icon: '⭐', items: parse(`⭐ star|🌈 rainbow|⚡ lightning|🔥 fire|🌸 flower blossom|🌻 sunflower|🍀 clover lucky|🌙 moon|☀️ sun|❄️ snow|💎 gem diamond|👑 crown|🎈 balloon|🚀 rocket|⚽ soccer|🏀 basketball|🏈 football|⚾ baseball|🏒 hockey|🎮 games gaming|🎸 guitar|🎨 art|📚 books reading|🎵 music|🍕 pizza|🍩 donut`) },
];

const ALL = [...FOOD, ...PEOPLE].flatMap(t => t.items.map(i => ({ ...i, k: `${i.k} ${t.name.toLowerCase()}` })))
  .filter((i, n, a) => a.findIndex(j => j.e === i.e) === n);

const norm = w => w.toLowerCase().replace(/[^a-z-]/g, '');
const stem = w => w.replace(/(es|s)$/, '');

/** Emoji whose keywords match every word typed (by prefix, plurals forgiven). */
export function searchEmoji(q) {
  const words = q.split(/\s+/).map(norm).filter(Boolean);
  if (!words.length) return [];
  return ALL.filter(i => {
    const keys = i.k.split(/[\s-]+/);
    return words.every(w => keys.some(k => k.startsWith(w) || stem(k) === stem(w)));
  });
}

// Ingredients and cooking words: a guess prefers the dish ("Beef tacos" is tacos, not beef).
const WEAK = new Set('beef pork chicken sausage bacon cheese butter garlic egg eggs rice bean beans fish shrimp onion tomato pepper roast fried grilled hot spicy sauce bowl soup'.split(' '));

/** A meal emoji guessed from its name ("Beef tacos" → 🌮, "Perogies & sausage" → 🥟), or null. */
export function guessFoodEmoji(name) {
  const words = name.split(/\s+/).map(norm).filter(w => w.length > 2);
  let best = null;
  words.forEach((w, at) => {
    const score = (WEAK.has(w) ? 100 : 0) + at;
    if (best && best.score <= score) return;
    for (const tab of FOOD) for (const i of tab.items) {
      if (i.k.split(/\s+/).some(k => k === w || stem(k) === stem(w))) { best = { e: i.e, score }; return; }
    }
  });
  return best?.e ?? null;
}

/** True for exactly one emoji (flags, skin tones, families and keycaps included). */
export function isEmoji(s) {
  const t = (s ?? '').trim();
  if (!t) return false;
  const g = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)];
  return g.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u.test(t);
}

/** The first emoji in what was typed or pasted, or null. */
export function firstEmoji(s) {
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s ?? ''))
    if (isEmoji(segment)) return segment;
  return null;
}

/**
 * The control: a big emoji button that opens the picker.
 * kind 'food' opens on the food tabs, 'people' on people and animals; search covers both.
 */
export function EmojiPicker({ value, onChange, kind = 'food', label = 'Pick an emoji' }) {
  const [open, setOpen] = useState(false);
  return html`<button type="button" class="emoji-btn" aria-haspopup="dialog" aria-label=${`${label}: ${value || 'none'}. Tap to change.`}
      onClick=${() => setOpen(true)}><span>${value || '＋'}</span><small>change</small></button>
    ${open && html`<${Sheet} kind=${kind} value=${value} label=${label}
      onPick=${e => { onChange(e); setOpen(false); }} onClose=${() => setOpen(false)} />`}`;
}

function Sheet({ kind, value, label, onPick, onClose }) {
  const ref = useRef(null);
  const tabs = kind === 'people' ? PEOPLE : FOOD;
  const [tab, setTab] = useState(0);
  const [q, setQ] = useState('');
  const [own, setOwn] = useState('');
  useEffect(() => {
    const d = ref.current;
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
    const sel = d.querySelector('.egrid button.on');
    if (sel) sel.scrollIntoView({ block: 'nearest' });
    return () => { if (d.open && d.close) d.close(); };
  }, []);
  const results = q.trim() ? searchEmoji(q) : tabs[tab].items;
  const typed = firstEmoji(own);
  // The sheet sits inside the page's forms, so Enter must never submit them.
  const enter = (e, pick) => { if (e.key === 'Enter') { e.preventDefault(); if (pick) onPick(pick); } };

  return html`<dialog ref=${ref} class="esheet" aria-label=${label}
      onCancel=${e => { e.preventDefault(); onClose(); }}
      onClick=${e => { if (e.target === ref.current) onClose(); }}>
    <div class="esheet-in">
      <div class="esheet-head"><b>${label}</b><span class="cur">${value}</span>
        <button type="button" class="btn" onClick=${onClose}>Close</button></div>
      <input class="in" type="search" placeholder="Search: taco, pasta, dog, star…" value=${q}
        onInput=${e => setQ(e.target.value)} onKeyDown=${e => enter(e, results[0]?.e)} />
      ${!q.trim() && html`<div class="etabs" role="tablist">${tabs.map((t, i) => html`
        <button type="button" role="tab" aria-selected=${i === tab} class=${i === tab ? 'on' : ''} onClick=${() => setTab(i)}>${t.icon} ${t.name}</button>`)}</div>`}
      <div class="egrid" role="listbox" aria-label=${q.trim() ? 'Search results' : tabs[tab].name}>
        ${results.map(i => html`<button type="button" role="option" aria-selected=${i.e === value} class=${i.e === value ? 'on' : ''}
          title=${i.k} aria-label=${i.k.split(' ')[0] || i.e} onClick=${() => onPick(i.e)}>${i.e}</button>`)}
        ${!results.length && html`<p class="note">Nothing for “${q}”. Try another word, or type an emoji below.</p>`}
      </div>
      <div class="eown">
        <input class="in emoji" placeholder="Type" aria-label="Type or paste any emoji" value=${own}
          onInput=${e => setOwn(e.target.value)} onKeyDown=${e => enter(e, typed)} />
        <button type="button" class="btn" disabled=${!typed} onClick=${() => onPick(typed)}>Use ${typed || 'it'}</button>
        <span class="meta">Or any emoji from your keyboard</span>
      </div>
    </div>
  </dialog>`;
}
