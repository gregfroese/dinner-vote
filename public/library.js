// The library for every family member: find a meal, filter by favourites / forgotten / lately / never tried,
// and suggest one that isn't there. Also the "already in the library" matching parents use when deciding.
import { useEffect, useState } from 'preact/hooks';
import { api, html } from './common.js';
import { EmojiPicker, guessFoodEmoji } from './emoji.js';

/* ---------- matching what's typed against the library ---------- */

const words = s => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w.length >= 3);
/** Does a meal name share a word (or the start of one) with what's typed? */
export function nameMatches(typed, name) {
  const q = words(typed);
  if (!q.length) return false;
  const w = words(name);
  return q.some(a => w.some(b => b.startsWith(a) || a.startsWith(b)));
}
const search = (q, m) => m.name.toLowerCase().includes(q.trim().toLowerCase()) || nameMatches(q, m.name);

/** "Already in the library" and "resting" hints for a name being typed. */
export function MatchHint({ name, lib, parent = false }) {
  if (!name.trim()) return null;
  const live = lib.meals.filter(m => search(name, m));
  const resting = lib.resting.filter(m => search(name, m));
  return html`
    ${live.length > 0 && html`<div class="hint">Already in the library: ${live.slice(0, 4).map((m, i) => html`${i ? ', ' : ''}${m.emoji} <b>${m.name}</b>`)}</div>`}
    ${resting.length > 0 && html`<div class="hint rest">💤 ${resting.map((m, i) => html`${i ? ', ' : ''}${m.emoji} <b>${m.name}</b>`)}
      ${resting.length === 1 ? ' is' : ' are'} resting (not on ballots).
      ${parent ? ' Bring it back rather than adding a second one?' : ' Suggest it and a parent can bring it back.'}</div>`}`;
}
export const restingMatch = (name, lib) => lib.resting.find(m => search(name, m)) ?? null;

export const ago = iso => {
  const d = Math.floor((Date.now() - new Date(iso)) / 86400e3);
  return d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};

/* ---------- filters ---------- */

const byName = (a, b) => a.name.localeCompare(b.name);
const FILTERS = [
  ['all', 'All', null, ms => [...ms].sort(byName)],
  ['fav', '😍 Favourites', 'What the family rates highest.', ms => ms.filter(m => m.favourite).sort((a, b) => a.favRank - b.favRank)],
  ['forgotten', '🕰️ Forgotten', "Liked, but we haven't had them in 2+ months.", ms => ms.filter(m => m.forgotten).sort((a, b) => b.daysSince - a.daysSince)],
  ['lately', '🕐 Had lately', 'Had in the last 4 weeks.', ms => ms.filter(m => m.daysSince !== null && m.daysSince < 28).sort((a, b) => a.daysSince - b.daysSince)],
  ['never', '✨ Never tried', "In the library, but we've never had them.", ms => ms.filter(m => m.daysSince === null).sort(byName)],
  ['ideas', '💡 Family ideas', 'Added because someone suggested them.', ms => ms.filter(m => m.suggestedBy).sort((a, b) => b.id - a.id)],
];
const MEDALS = ['🥇', '🥈', '🥉'];
const when = m => (m.daysSince === null ? 'Never had it' : m.daysSince < 7 ? 'This week' : `${Math.round(m.daysSince / 7)} weeks ago`);

/* ---------- the screen ---------- */

export function Library({ me, say }) {
  const [lib, setLib] = useState(null);
  const [sug, setSug] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [suggesting, setSuggesting] = useState(false);
  const load = async () => {
    const [l, s] = await Promise.all([api('GET', '/api/library'), api('GET', '/api/suggestions')]);
    setLib(l); setSug(s);
  };
  useEffect(() => { load().catch(e => say(e.message)); }, []);
  if (!lib || !sug) return null;

  const searching = q.trim() !== '';
  const lists = Object.fromEntries(FILTERS.map(([k, , , fn]) => [k, fn(lib.meals)]));
  const shown = searching ? lists.all.filter(m => search(q, m)) : lists[filter];
  const exact = lib.meals.some(m => m.name.toLowerCase() === q.trim().toLowerCase());
  const note = !searching && FILTERS.find(f => f[0] === filter)[2];
  return html`
    <div class="head"><div><h1>Our meals 📚</h1><p>${lib.meals.length} meals in the library</p></div>
      <a class="toplink" href="#">← Back</a></div>
    <div class="pad" style="padding-top:4px">
      <input class="bigsearch" type="search" placeholder="🔎 Find a meal, or suggest one…" aria-label="Find a meal, or suggest one"
        value=${q} onInput=${e => { setQ(e.target.value); setSuggesting(false); }} />
      ${suggesting
        ? html`<div class="sec" style="margin:10px 0 0"><h3>Suggest a meal <button class="btn" onClick=${() => setSuggesting(false)}>Cancel</button></h3>
            <${SuggestForm} key=${q} lib=${lib} sug=${sug} me=${me} say=${say} startName=${q.trim()}
              onSent=${() => { setQ(''); setSuggesting(false); load(); }} /></div>`
        : html`
          <div class="fchips" role="tablist">${FILTERS.map(([k, label]) => (k === 'all' || lists[k].length > 0) && html`
            <button role="tab" aria-selected=${!searching && filter === k} class=${!searching && filter === k ? 'on' : ''}
              onClick=${() => { setFilter(k); setQ(''); }}>${label}${k !== 'all' && html` <small>${lists[k].length}</small>`}</button>`)}</div>
          ${note && html`<div class="note" style="margin:4px 2px 0">${note}</div>`}
          <div class="tiles">
            ${shown.map(m => html`<div class="tile">
              ${!searching && filter === 'fav' && m.favRank < 3 && html`<div class="rank">${MEDALS[m.favRank]}</div>`}
              <div class="e">${m.emoji}</div><div class="n">${m.name}</div>
              <div class="w">${!searching && filter === 'ideas' ? `💡 ${m.suggestedBy}'s idea` : when(m)}</div></div>`)}
            ${searching && !exact && html`<button class="tile sug" onClick=${() => setSuggesting(true)}><div class="e">💡</div>
              <div class="n">Suggest “${q.trim()}”</div><div class="w">${shown.length ? 'Not what you meant?' : 'Not in the library yet'}</div></button>`}
          </div>
          ${!searching && html`<div class="note center" style="margin-top:10px">Can't find it? Type it above and tap 💡 to suggest it.</div>`}`}
    </div>
    ${sug.mine.length > 0 && html`<div class="sec"><h3>My ideas</h3>${sug.mine.map(s => html`<${IdeaRow} s=${s} />`)}</div>`}`;
}

function SuggestForm({ lib, sug, me, onSent, say, startName }) {
  const [name, setName] = useState(startName);
  const [emoji, setEmoji] = useState(guessFoodEmoji(startName) ?? '🍽️');
  const [picked, setPicked] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const waiting = sug.mine.filter(s => s.status === 'waiting').length;
  if (!me.isParent && waiting >= sug.limit) {
    return html`<div class="note">You have ${sug.limit} ideas waiting. Once a parent looks at them you can send more.</div>`;
  }
  const send = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      await api('POST', '/api/suggestions', { name, emoji, note });
      say(me.isParent ? `${name.trim()} is in the library` : 'Sent! A parent will take a look.');
      onSent();
    } catch (x) { say(x.message); setBusy(false); }
  };
  return html`<form onSubmit=${send}>
    <div class="row">
      <${EmojiPicker} kind="food" label="Meal emoji" value=${emoji} onChange=${v => { setEmoji(v); setPicked(true); }} />
      <input class="in" style="flex:1;margin:0;min-width:0" placeholder="What should we have?" required maxLength="60" value=${name}
        onInput=${e => { setName(e.target.value); if (!picked) setEmoji(guessFoodEmoji(e.target.value) ?? '🍽️'); }} />
    </div>
    <${MatchHint} name=${name} lib=${lib} />
    <input class="in" style="margin-top:8px" maxLength="200" placeholder="Anything else? (optional) e.g. the one Grandma makes"
      aria-label="Note for a parent" value=${note} onInput=${e => setNote(e.target.value)} />
    <button class="cta" disabled=${busy}>${me.isParent ? 'Add to the library' : 'Send to a parent'}</button>
    ${!me.isParent && html`<div class="counter">${waiting} of ${sug.limit} ideas waiting</div>`}
  </form>`;
}

const STATUS = { waiting: '⏳ Waiting', added: '✅ Added', declined: 'Not this time' };
function IdeaRow({ s }) {
  return html`<div>
    <div class="lrow"><span class="e">${s.emoji}</span><span class="n">${s.name}
      ${s.status === 'added' && s.onBallot && html`<div class="meta">On the next ballot as your pick</div>`}</span>
      <span class="st ${s.status}">${STATUS[s.status]}</span></div>
    ${s.status === 'declined' && s.reason && html`<div class="why">“${s.reason}”</div>`}
  </div>`;
}
