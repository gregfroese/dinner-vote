// PROTOTYPE (branch prototype/suggestions, never merge). Question: how should a family member's Library +
// Suggest screens, and a parent's suggestion queue, look and behave? Three variants, switchable with ?variant=
// (A, B, C) or the bar at the bottom. Suggestions live in server memory (/api/proto/*) and reset on restart.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, html, lastHad } from './common.js';
import { EmojiPicker, guessFoodEmoji } from './emoji.js';

export const VARIANTS = { A: 'List + suggest sheet', B: 'Search-first', C: 'Two tabs, by when' };
const KEYS = Object.keys(VARIANTS);
export const variant = (() => {
  const v = new URLSearchParams(location.search).get('variant') ?? localStorage.getItem('protoVariant') ?? 'A';
  const k = KEYS.includes(v) ? v : 'A';
  localStorage.setItem('protoVariant', k);
  return k;
})();

const css = `
.pbar{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:200;background:#1d1a17;color:#fff;border-radius:999px;
  padding:6px 8px;display:flex;gap:6px;align-items:center;font:600 13px system-ui;box-shadow:0 6px 24px rgba(0,0,0,.35);white-space:nowrap}
.pbar button,.pbar a{background:#3a332d;color:#fff;border-radius:999px;padding:5px 9px;font:inherit;text-decoration:none}
.pbar .lbl{padding:0 4px}.pbar .who{font-weight:400;opacity:.85}
body{padding-bottom:70px}
.pbadge{display:inline-block;min-width:18px;padding:1px 6px;margin-left:4px;border-radius:999px;background:#d2452b;color:#fff;font-size:11px;font-weight:700;text-align:center}
.lrow{display:flex;align-items:center;gap:10px;padding:9px 2px;border-bottom:1px solid var(--line)}
.lrow:last-child{border-bottom:0}.lrow .e{font-size:26px;width:34px;text-align:center}.lrow .n{flex:1;font-weight:600}
.lrow .w{font-size:12px;color:var(--mute);text-align:right}
.hint{font-size:13px;margin-top:6px;padding:8px 10px;border-radius:10px;background:#fff6e0;color:#7a5a00}
.hint.rest{background:#eef2f7;color:#3c4d63}
.st{font-size:12px;font-weight:700;padding:3px 8px;border-radius:999px;white-space:nowrap}
.st.waiting{background:#fff1cc;color:#8a6200}.st.added{background:#e2f5e9;color:#1d7a46}.st.declined{background:#f3ebe2;color:#6b5d50}
.why{font-size:13px;color:var(--mute);margin:2px 0 0 44px;font-style:italic}
.sheet-bg{position:fixed;inset:0;background:rgba(30,20,10,.35);z-index:50;display:flex;align-items:flex-end}
.sheet{background:var(--bg);width:100%;border-radius:20px 20px 0 0;padding:16px 16px 90px;max-height:88vh;overflow:auto}
.sheet h3{margin:0 0 8px}
.bigsearch{width:100%;font-size:18px;padding:14px;border-radius:14px;border:2px solid var(--line);background:#fff}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.tile{background:#fff;border-radius:14px;padding:10px 6px;text-align:center;box-shadow:0 1px 6px rgba(80,50,20,.06)}
.tile .e{font-size:34px}.tile .n{font-size:13px;font-weight:600;line-height:1.2;margin-top:2px}.tile .w{font-size:11px;color:var(--mute);margin-top:3px}
.tile.sug{border:2px dashed var(--accent);background:#fff8f3;cursor:pointer}
.seg{display:flex;background:var(--soft);border-radius:12px;padding:3px;margin:8px 14px 0}
.seg button{flex:1;padding:9px;border-radius:10px;font-weight:700;font-size:14px}.seg button.on{background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.08)}
.chips{display:flex;flex-wrap:wrap;gap:6px}.mchip{background:#fff;border:1px solid var(--line);border-radius:999px;padding:6px 10px;font-size:14px}
.bucket{margin-top:12px}.bucket h4{margin:0 0 6px;font-size:13px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}
.icard{background:#fff;border-radius:16px;padding:12px;margin-top:10px;box-shadow:0 1px 6px rgba(80,50,20,.07)}
.icard .top{display:flex;align-items:center;gap:10px}.icard .e{font-size:30px}.icard .n{flex:1;font-weight:700}
.qcard{border:1px solid var(--line);border-radius:14px;padding:12px;margin-top:10px;background:#fff}
.qcard .by{font-size:13px;color:var(--mute)}.qcard .note{font-style:italic;margin:4px 0 8px;color:var(--ink)}
.qbtns{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.banner{margin:10px 14px 0;padding:12px 14px;border-radius:14px;background:#fff1cc;display:flex;align-items:center;gap:8px;font-weight:600}
.banner span{flex:1}
.fchips{display:flex;gap:6px;overflow-x:auto;margin-top:10px;padding-bottom:2px;scrollbar-width:none}
.fchips button{flex:none;padding:7px 11px;border-radius:999px;background:#fff;border:1px solid var(--line);font-weight:600;font-size:13px}
.fchips button.on{background:var(--ink);color:#fff;border-color:var(--ink)}.fchips small{opacity:.6;font-weight:400}
.tile{position:relative}.tile .rank{position:absolute;top:4px;left:6px;font-size:16px}
.counter{font-size:12px;color:var(--mute);margin-top:6px}
`;
document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);

/* ---------- shared bits ---------- */

export function useProto() {
  const [d, setD] = useState(null);
  const load = async () => {
    const [lib, sug] = await Promise.all([api('GET', '/api/proto/library'), api('GET', '/api/proto/suggestions')]);
    setD({ lib, sug });
  };
  useEffect(() => { load(); }, []);
  return [d, load];
}

const norm = s => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length >= 3);
/** Library meals whose name shares a word (or a word's start) with what's being typed. */
export function matches(name, lib) {
  const q = norm(name);
  if (!q.length) return [];
  const hit = m => { const w = norm(m.name); return q.some(a => w.some(b => b.startsWith(a) || a.startsWith(b))); };
  return [...lib.meals.filter(hit).map(m => ({ ...m, archived: false })), ...lib.archived.filter(hit).map(m => ({ ...m, archived: true }))];
}

function MatchHint({ name, lib, parent = false }) {
  const ms = matches(name, lib);
  if (!ms.length) return null;
  const live = ms.filter(m => !m.archived), rest = ms.filter(m => m.archived);
  return html`${live.length > 0 && html`<div class="hint">Already in the library: ${live.map((m, i) => html`${i ? ', ' : ''}${m.emoji} <b>${m.name}</b>`)}</div>`}
    ${rest.length > 0 && html`<div class="hint rest">💤 ${rest.map(m => html`${m.emoji} <b>${m.name}</b> `)}${parent ? 'is resting (not on ballots). Bring it back rather than adding a second one?' : 'is resting (not on ballots). Suggest it and a parent can bring it back.'}</div>`}`;
}

const ago = iso => { const d = Math.round((Date.now() - new Date(iso)) / 86400e3); return d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };

function SuggestForm({ lib, sug, me, onSent, say, startName = '' }) {
  const [name, setName] = useState(startName);
  const [emoji, setEmoji] = useState(guessFoodEmoji(startName) ?? '🍽️');
  const [picked, setPicked] = useState(false);
  const [note, setNote] = useState('');
  const waiting = sug.mine.filter(s => s.status === 'waiting').length;
  const full = !me.isParent && waiting >= sug.limit;
  const send = async e => {
    e.preventDefault();
    try {
      await api('POST', '/api/proto/suggestions', { name, emoji, note });
      say(me.isParent ? `${name} is in the library` : `Sent! A parent will take a look.`);
      setName(''); setNote(''); setEmoji('🍽️'); setPicked(false);
      onSent();
    } catch (x) { say(x.message); }
  };
  if (full) return html`<div class="note">You have ${sug.limit} ideas waiting. Once a parent looks at them you can send more.</div>`;
  return html`<form onSubmit=${send}>
    <div class="row">
      <${EmojiPicker} kind="food" label="Meal emoji" value=${emoji} onChange=${v => { setEmoji(v); setPicked(true); }} />
      <input class="in" style="flex:1;margin:0;min-width:0" placeholder="What should we have?" required value=${name}
        onInput=${e => { setName(e.target.value); if (!picked) setEmoji(guessFoodEmoji(e.target.value) ?? '🍽️'); }} />
    </div>
    <${MatchHint} name=${name} lib=${lib} />
    <input class="in" style="margin-top:8px" placeholder="Anything else? (optional) e.g. the one Grandma makes" value=${note} onInput=${e => setNote(e.target.value)} />
    <button class="cta">${me.isParent ? 'Add to the library' : 'Send to a parent'}</button>
    ${!me.isParent && html`<div class="counter">${waiting} of ${sug.limit} ideas waiting</div>`}
  </form>`;
}

const STATUS = { waiting: ['waiting', '⏳ Waiting'], added: ['added', '✅ Added'], declined: ['declined', 'Not this time'] };
function StatusRow({ s }) {
  const [cls, label] = STATUS[s.status];
  return html`<div>
    <div class="lrow"><span class="e">${s.emoji}</span><span class="n">${s.name}
      ${s.status === 'added' && s.ballot && html`<div class="meta">On the next ballot as your pick</div>`}</span><span class="st ${cls}">${label}</span></div>
    ${s.status === 'declined' && s.reason && html`<div class="why">“${s.reason}”</div>`}
  </div>`;
}

const Head = ({ title, sub }) => html`<div class="head"><div><h1>${title}</h1>${sub && html`<p>${sub}</p>`}</div>
  <a class="toplink" href="#" onClick=${e => { e.preventDefault(); location.hash = ''; }}>← Back</a></div>`;

/* ---------- family member: the library screen ---------- */

export function KidLibrary({ me, say }) {
  const [d, reload] = useProto();
  if (!d) return null;
  const V = { A: KidA, B: KidB, C: KidC }[variant];
  return html`<${V} me=${me} lib=${d.lib} sug=${d.sug} reload=${reload} say=${say} />`;
}

// A: a plain list of meals; "Suggest a meal" opens a sheet; my ideas sit at the top.
function KidA({ me, lib, sug, reload, say }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const shown = lib.meals.filter(m => m.name.toLowerCase().includes(q.toLowerCase()));
  return html`
    <${Head} title="Our meals 📚" sub=${`${lib.meals.length} meals in the library`} />
    <div class="pad" style="padding-top:4px"><button class="cta" onClick=${() => setOpen(true)}>💡 Suggest a meal</button></div>
    ${sug.mine.length > 0 && html`<div class="sec"><h3>My ideas</h3>${sug.mine.map(s => html`<${StatusRow} s=${s} />`)}</div>`}
    <div class="sec"><h3>All meals</h3>
      <input class="in" style="margin:0 0 6px" placeholder="Search" value=${q} onInput=${e => setQ(e.target.value)} />
      ${shown.map(m => html`<div class="lrow"><span class="e">${m.emoji}</span><span class="n">${m.name}
        ${m.addedBy && html`<div class="meta">💡 ${m.addedBy}'s idea</div>`}</span><span class="w">${lastHad(m.daysSince)}</span></div>`)}
    </div>
    ${open && html`<div class="sheet-bg" onClick=${e => e.target === e.currentTarget && setOpen(false)}><div class="sheet">
      <div class="row" style="justify-content:space-between"><h3>Suggest a meal</h3><button class="btn" onClick=${() => setOpen(false)}>Close</button></div>
      <${SuggestForm} lib=${lib} sug=${sug} me=${me} say=${say} onSent=${() => { setOpen(false); reload(); }} />
    </div></div>`}`;
}

// B: one box does both: type to find a meal; if it isn't there, suggest what you typed. Chips filter the tiles.
const FILTERS = {
  all: ['All', ms => [...ms].sort((a, b) => a.name.localeCompare(b.name))],
  fav: ['😍 Favourites', ms => ms.filter(m => m.fav).sort((a, b) => a.favRank - b.favRank)],
  forgotten: ['🕰️ Forgotten', ms => ms.filter(m => m.forgotten).sort((a, b) => b.daysSince - a.daysSince)],
  lately: ['🕐 Had lately', ms => ms.filter(m => m.daysSince !== null && m.daysSince < 28).sort((a, b) => a.daysSince - b.daysSince)],
  never: ['✨ Never tried', ms => ms.filter(m => m.daysSince === null)],
  ideas: ['💡 Family ideas', ms => ms.filter(m => m.addedBy)],
};
const FILTER_NOTE = {
  fav: 'What the family rates highest.',
  forgotten: 'Liked, but we haven\'t had them in 2+ months.',
  lately: 'Had in the last 4 weeks.',
  never: 'In the library, but we\'ve never had them.',
  ideas: 'Added because someone suggested them.',
};
const sub = m => (m.daysSince === null ? 'Never had it' : m.daysSince < 7 ? 'This week' : `${Math.round(m.daysSince / 7)} weeks ago`);

function KidB({ me, lib, sug, reload, say }) {
  const [q, setQ] = useState('');
  const [f, setF] = useState('all');
  const [suggesting, setSuggesting] = useState(false);
  const searching = q.trim() !== '';
  const pool = searching ? lib.meals : FILTERS[f][1](lib.meals);
  const shown = searching
    ? FILTERS.all[1](pool.filter(m => matches(q, { meals: [m], archived: [] }).length || m.name.toLowerCase().includes(q.toLowerCase())))
    : pool;
  const exact = lib.meals.some(m => m.name.toLowerCase() === q.trim().toLowerCase());
  const counts = Object.fromEntries(Object.entries(FILTERS).map(([k, [, fn]]) => [k, fn(lib.meals).length]));
  return html`
    <${Head} title="Our meals 📚" />
    <div class="pad" style="padding-top:4px">
      <input class="bigsearch" placeholder="🔎 Find a meal, or suggest one…" value=${q} onInput=${e => { setQ(e.target.value); setSuggesting(false); }} />
      ${!suggesting && html`<div class="fchips">${Object.entries(FILTERS).map(([k, [label]]) => (k === 'all' || counts[k] > 0) && html`
        <button class=${!searching && f === k ? 'on' : ''} onClick=${() => { setF(k); setQ(''); }}>${label}${k !== 'all' ? html` <small>${counts[k]}</small>` : ''}</button>`)}</div>`}
      ${!searching && !suggesting && FILTER_NOTE[f] && html`<div class="note" style="margin:2px 2px 0">${FILTER_NOTE[f]}</div>`}
      ${suggesting
        ? html`<div class="sec" style="margin:10px 0 0"><h3>Suggest it <button class="btn" onClick=${() => setSuggesting(false)}>Cancel</button></h3>
            <${SuggestForm} key=${q} lib=${lib} sug=${sug} me=${me} say=${say} startName=${q} onSent=${() => { setQ(''); setSuggesting(false); reload(); }} /></div>`
        : html`<div class="tiles" style="margin-top:10px">
            ${shown.map(m => html`<div class="tile">${f === 'fav' && !searching && m.favRank < 3 ? html`<div class="rank">${['🥇', '🥈', '🥉'][m.favRank]}</div>` : ''}
              <div class="e">${m.emoji}</div><div class="n">${m.name}</div>
              <div class="w">${m.addedBy && f === 'ideas' ? `💡 ${m.addedBy}'s idea` : sub(m)}</div></div>`)}
            ${searching && !exact && html`<div class="tile sug" onClick=${() => setSuggesting(true)}><div class="e">💡</div>
              <div class="n">Suggest “${q.trim()}”</div><div class="w">${shown.length ? 'Not what you meant?' : 'Not in the library yet'}</div></div>`}
          </div>
          ${!searching && html`<div class="note center" style="margin-top:10px">Can't find it? Type it above and tap 💡 to suggest it.</div>`}`}
    </div>
    ${sug.mine.length > 0 && html`<div class="sec"><h3>My ideas</h3>${sug.mine.map(s => html`<${StatusRow} s=${s} />`)}</div>`}`;
}

// C: two tabs. Our meals grouped by when we last had them; My ideas has the form and big status cards.
function KidC({ me, lib, sug, reload, say }) {
  const [tab, setTab] = useState('meals');
  const waiting = sug.mine.filter(s => s.status === 'waiting').length;
  const buckets = [
    ['Had lately', m => m.daysSince !== null && m.daysSince < 21],
    ['A few weeks ago', m => m.daysSince !== null && m.daysSince >= 21 && m.daysSince < 60],
    ['Not in ages', m => m.daysSince !== null && m.daysSince >= 60],
    ['Never tried', m => m.daysSince === null],
  ];
  return html`
    <${Head} title="Our meals 📚" />
    <div class="seg">
      <button class=${tab === 'meals' ? 'on' : ''} onClick=${() => setTab('meals')}>🍽️ Our meals</button>
      <button class=${tab === 'ideas' ? 'on' : ''} onClick=${() => setTab('ideas')}>💡 My ideas${waiting ? html`<span class="pbadge">${waiting}</span>` : ''}</button>
    </div>
    ${tab === 'meals' ? html`<div class="pad">
        ${buckets.map(([t, f]) => { const ms = lib.meals.filter(f); return ms.length > 0 && html`<div class="bucket"><h4>${t}</h4>
          <div class="chips">${ms.map(m => html`<span class="mchip">${m.emoji} ${m.name}${m.addedBy ? ' 💡' : ''}</span>`)}</div></div>`; })}
        <button class="cta ghost" style="margin-top:16px" onClick=${() => setTab('ideas')}>💡 Got an idea? Suggest a meal</button>
      </div>`
    : html`<div class="sec"><h3>Suggest a meal</h3><${SuggestForm} lib=${lib} sug=${sug} me=${me} say=${say} onSent=${reload} /></div>
      <div class="pad">${sug.mine.map(s => html`<div class="icard"><div class="top"><span class="e">${s.emoji}</span>
          <span class="n">${s.name}<div class="meta">Sent ${ago(s.at)}</div></span><span class="st ${STATUS[s.status][0]}">${STATUS[s.status][1]}</span></div>
          ${s.status === 'added' && html`<div class="note">${s.ballot ? '🎉 It\'s on the next ballot as your pick!' : 'It\'s in the library now. It can come up on a ballot.'}</div>`}
          ${s.status === 'declined' && html`<div class="note">${s.reason ? html`A parent said: “${s.reason}”` : 'A parent passed on this one.'}</div>`}
          ${s.status === 'waiting' && html`<div class="note">A parent hasn't looked yet.</div>`}
        </div>`)}
        ${!sug.mine.length && html`<div class="note center">Your ideas show up here.</div>`}</div>`}`;
}

/* ---------- parents: the queue ---------- */

export function useWaitingCount() {
  const [n, setN] = useState(0);
  useEffect(() => { api('GET', '/api/proto/suggestions').then(s => setN(s.waitingCount)).catch(() => {}); }, []);
  return n;
}
export const Badge = ({ n }) => (n ? html`<span class="pbadge">${n}</span>` : null);

function QueueCard({ s, lib, run }) {
  const [name, setName] = useState(s.name);
  const [emoji, setEmoji] = useState(s.emoji);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const ms = matches(name, lib);
  const resting = ms.find(m => m.archived);
  const go = (action, extra = {}) => run(() => api('POST', `/api/proto/suggestions/${s.id}/${action}`, { name, emoji, reason, ...extra }),
    action === 'decline' ? `Told ${s.byName}: not this time` : `${name} is in the library${action === 'add-ballot' ? `, on the next ballot as ${s.byName}'s pick` : ''}`);
  return html`<div class="qcard">
    <div class="by">From <b>${s.byName}</b> · ${ago(s.at)}</div>
    ${s.note && html`<div class="note">“${s.note}”</div>`}
    <div class="row" style="margin-top:6px">
      <${EmojiPicker} kind="food" label="Meal emoji" value=${emoji} onChange=${setEmoji} />
      <input class="in" style="flex:1;margin:0;min-width:0" value=${name} onInput=${e => setName(e.target.value)} />
    </div>
    <${MatchHint} name=${name} lib=${lib} parent />
    ${declining
      ? html`<input class="in" style="margin-top:8px" placeholder=${`Why not? (optional, ${s.byName} sees this)`} value=${reason} onInput=${e => setReason(e.target.value)} />
        <div class="qbtns"><button class="btn danger" onClick=${() => go('decline')}>Not this time</button><button class="btn" onClick=${() => setDeclining(false)}>Cancel</button></div>`
      : html`<div class="qbtns">
        ${resting
          ? html`<button class="btn on" onClick=${() => go('restore', { mealId: resting.id })}>♻️ Bring back ${resting.name}</button>
                 <button class="btn" onClick=${() => go('restore', { mealId: resting.id, ballot: true })}>♻️ + next ballot</button>`
          : html`<button class="btn on" onClick=${() => go('add')}>Add</button><button class="btn" onClick=${() => go('add-ballot')}>Add + next ballot</button>`}
        <button class="btn danger" onClick=${() => setDeclining(true)}>Decline…</button></div>`}
  </div>`;
}

/** The waiting suggestions. `compact` is the one-at-a-time reviewer used by variant C. */
export function ParentQueue({ say, oneAtATime = false, onChange }) {
  const [d, reload] = useProto();
  const [i, setI] = useState(0);
  if (!d) return null;
  const run = async (fn, msg) => { try { await fn(); say(msg); } catch (e) { say(e.message); } await reload(); onChange?.(); };
  const w = d.sug.waiting;
  if (!w.length) return html`<div class="note">No ideas waiting. When someone suggests a meal it shows up here.</div>`;
  if (oneAtATime) {
    const s = w[Math.min(i, w.length - 1)];
    return html`<div class="note">${Math.min(i, w.length - 1) + 1} of ${w.length}</div>
      <${QueueCard} key=${s.id} s=${s} lib=${d.lib} run=${run} />
      ${w.length > 1 && html`<button class="btn" style="margin-top:8px" onClick=${() => setI((i + 1) % w.length)}>Skip for now →</button>`}`;
  }
  return html`${w.map(s => html`<${QueueCard} key=${s.id} s=${s} lib=${d.lib} run=${run} />`)}`;
}

/** Variant C: a banner on every parent tab that opens the reviewer. */
export function IdeasBanner({ say }) {
  const [n, setN] = useState(0);
  const [open, setOpen] = useState(false);
  const refresh = () => api('GET', '/api/proto/suggestions').then(s => setN(s.waitingCount));
  useEffect(() => { refresh(); }, [open]);
  return html`${n > 0 && html`<div class="banner"><span>💡 ${n} meal idea${n === 1 ? '' : 's'} from the family</span>
      <button class="btn on" onClick=${() => setOpen(true)}>Review</button></div>`}
    ${open && html`<div class="sheet-bg" onClick=${e => e.target === e.currentTarget && setOpen(false)}><div class="sheet">
      <div class="row" style="justify-content:space-between"><h3>Meal ideas</h3><button class="btn" onClick=${() => setOpen(false)}>Done</button></div>
      <${ParentQueue} say=${say} oneAtATime />
    </div></div>`}`;
}

/** Variant B's tab: the queue, then what's been decided. */
export function IdeasTab({ say }) {
  const [d] = useProto();
  return html`<div class="sec"><h3>Waiting for you</h3><${ParentQueue} say=${say} /></div>
    <div class="sec"><h3>Your own idea?</h3><div class="note">Parents add meals straight from the Library tab.</div></div>`;
}

/* ---------- the prototype bar ---------- */

export function ProtoBar() {
  const [who, setWho] = useState([]);
  useEffect(() => { api('GET', '/api/proto/who').then(setWho).catch(() => {}); }, []);
  const go = k => { const u = new URL(location.href); u.searchParams.set('variant', k); localStorage.setItem('protoVariant', k); location.href = u.toString(); };
  const step = n => go(KEYS[(KEYS.indexOf(variant) + n + KEYS.length) % KEYS.length]);
  useEffect(() => {
    const f = e => { if (e.target.closest?.('input,textarea,[contenteditable]')) return; if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, []);
  return html`<div class="pbar">
    <button onClick=${() => step(-1)} aria-label="Previous variant">←</button>
    <span class="lbl">${variant} · ${VARIANTS[variant]}</span>
    <button onClick=${() => step(1)} aria-label="Next variant">→</button>
    <span class="who">as</span>${who.map(p => html`<a href=${p.join} title=${`View as ${p.name}`}>${p.avatar}</a>`)}
    <button title="Put the example ideas back" onClick=${async () => { await api('POST', '/api/proto/reset'); location.reload(); }}>↺</button>
  </div>`;
}
