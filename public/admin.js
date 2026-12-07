// Parent pages: this week's vote & plan, the meal library, the family (QR cards), and settings.
import { useEffect, useState } from 'preact/hooks';
import { api, html, render, RATINGS, DAYS, WEEKDAYS, Reason, weekLabel, when, untilText } from './common.js';
import { EmojiPicker, guessFoodEmoji } from './emoji.js';
import { MatchHint, restingMatch, ago } from './library.js';

const TABS = { week: '🗳️ Week', ideas: '💡 Ideas', library: '📚 Library', family: '👪 Family', settings: '⚙️ Settings' };

let toastTimer;
function useToast() {
  const [msg, setMsg] = useState(null);
  return [msg, m => { setMsg(m); clearTimeout(toastTimer); toastTimer = setTimeout(() => setMsg(null), 3000); }];
}

/** Runs an API action, reports errors, then reloads. */
const act = (say, reload) => async (fn, done) => {
  try { await fn(); if (done) say(done); } catch (e) { say(e.message); }
  await reload();
};

function Admin() {
  const [tab, setTab] = useState(location.hash.slice(1) in TABS ? location.hash.slice(1) : 'week');
  const [denied, setDenied] = useState(null);
  const [toast, say] = useToast();
  useEffect(() => { history.replaceState(null, '', '#' + tab); }, [tab]);
  const [ideas, setIdeas] = useState(0); // suggestions waiting, for the tab's count
  useEffect(() => {
    api('GET', '/api/admin/overview').catch(e => (e.status === 401 || e.status === 403) && setDenied(e.message));
    api('GET', '/api/admin/suggestions').then(q => setIdeas(q.waiting.length)).catch(() => {});
  }, []);
  if (denied) return html`<div class="empty"><div class="big">🔒</div><h2>${denied}</h2><p><a href="/">Back to voting</a></p></div>`;
  const Page = { week: Week, ideas: Ideas, library: Library, family: Family, settings: Settings }[tab];
  return html`
    <div class="head"><div><h1>Dinner vote</h1><p>Parent controls</p></div><a class="toplink" href="/">Vote 🍽️</a></div>
    <div class="tabs">${Object.entries(TABS).map(([k, v]) => html`<button class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${v}${k === 'ideas' && ideas > 0 && html`<span class="count">${ideas}</span>`}</button>`)}</div>
    <${Page} say=${say} onCount=${setIdeas} />
    ${toast && html`<div class="toast">${toast}</div>`}`;
}

/* ---------------- Week ---------------- */

function Week({ say }) {
  const [ov, setOv] = useState(null);
  const [meals, setMeals] = useState([]);
  const [people, setPeople] = useState([]);
  const load = async () => {
    const [o, m, p] = await Promise.all([api('GET', '/api/admin/overview'), api('GET', '/api/admin/meals'), api('GET', '/api/admin/people')]);
    setOv(o); setMeals(m.filter(x => !x.archived)); setPeople(p);
  };
  useEffect(() => { load(); const t = setInterval(load, 30_000); return () => clearInterval(t); }, []);
  if (!ov) return null;
  const run = act(say, load);
  const up = ov.upcoming;

  return html`
    ${!up && html`<div class="sec"><h3>Next week <small>${weekLabel(ov.upcomingStart)}</small></h3>
      <div class="note">${ov.scheduleEnabled ? `Voting opens automatically ${when(ov.opensAt)}.`
        : 'The weekly schedule is off. Turn it on in Settings once the library is ready, or open voting by hand.'}</div>
      <button class="cta" onClick=${() => run(() => api('POST', '/api/admin/weeks/open'), 'Voting is open')}>Open voting now</button>
    </div>`}

    ${up && up.status === 'voting' && html`<${Voting} up=${up} nights=${ov.nights} meals=${meals} people=${people} run=${run} />`}
    ${up && up.status !== 'voting' && html`<${Planning} up=${up} nights=${ov.nights} meals=${meals} people=${people} run=${run} />`}
    ${ov.thisWeek && html`<${Eating} plan=${ov.thisWeek} today=${ov.today} run=${run} />`}`;
}

function Progress({ up }) {
  const done = up.progress.filter(p => p.of && p.rated === p.of).length;
  return html`<div class="who">${up.progress.map(p => html`<div>
    <div class="av">${p.avatar}<i>${p.of && p.rated === p.of ? '✅' : `${p.rated}/${p.of}`}</i></div>${p.name}</div>`)}</div>
    <div class="note">${done} of ${up.progress.length} done</div>`;
}

/** The plan's winners: the best-ranked meals that got any votes, one per night. */
const winnersOf = (up, nights) => up.results.filter(r => r.avg !== null).slice(0, nights.length);
const ORD = n => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th'}`;

function Results({ up, people, onRemove, cutoff = 0, plannedOn = new Map(), leading = false }) {
  const cols = people.length + 2 + (onRemove ? 1 : 0);
  return html`<table>
    <tr><th></th>${people.map(p => html`<th title=${p.name}>${p.avatar}</th>`)}<th title="Average rating (0–3)">Avg</th>${onRemove && html`<th></th>`}</tr>
    ${up.results.map((r, i) => html`
      ${cutoff > 0 && i === cutoff && html`<tr class="cutoff"><td colspan=${cols}>${leading ? 'below this line would not make the plan' : 'below the winners'}</td></tr>`}
      <tr class=${cutoff > 0 && i < cutoff && r.avg !== null ? 'win' : ''}>
      <td class="m"><span class="rk">${cutoff > 0 && i < cutoff && r.avg !== null ? '🏆' : `${i + 1}.`}</span> ${r.meal.emoji} ${r.meal.name}
        ${plannedOn.has(r.mealId) && html`<span class="chip pday">📅 ${plannedOn.get(r.mealId)}</span>`}
        <br /><${Reason} reason=${r.reason} pickedBy=${r.pickedBy} /></td>
      ${people.map(p => html`<td>${r.ratings[p.id] === undefined ? html`<span style="color:#ccc">·</span>` : RATINGS[r.ratings[p.id]].e}</td>`)}
      <td class="s">${r.avg === null ? '–' : r.avg.toFixed(1)}${r.nopes ? html` <span title="${r.nopes} said nope" style="font-size:11px">🙅${r.nopes > 1 ? r.nopes : ''}</span>` : ''}</td>
      ${onRemove && html`<td><button class="btn danger" title="Take off the ballot" onClick=${() => onRemove(r)}>×</button></td>`}
    </tr>`)}
  </table>`;
}

function Voting({ up, nights, meals, people, run }) {
  const [add, setAdd] = useState('');
  const onBallot = new Set(up.results.map(r => r.mealId));
  return html`
    <div class="sec"><h3>Voting · ${weekLabel(up.start)} <small>closes ${when(up.closesAt)} · ${untilText(up.closesAt)}</small></h3>
      <${Progress} up=${up} />
      <button class="cta ghost" onClick=${() => confirm('Close voting now and suggest a plan?') && run(() => api('POST', `/api/admin/weeks/${up.weekId}/close`), 'Voting closed')}>Close voting now</button>
    </div>
    <div class="sec"><h3>Ballot & results <small>ranked by average</small></h3>
      <${Results} up=${up} people=${people} cutoff=${nights.length} leading
        onRemove=${r => confirm(`Take ${r.meal.name} off the ballot? Its votes are deleted.`) && run(() => api('DELETE', `/api/admin/weeks/${up.weekId}/ballot/${r.mealId}`))} />
      <div class="row" style="margin-top:10px">
        <select class="in" style="flex:1;margin:0" value=${add} onChange=${e => setAdd(e.target.value)}>
          <option value="">Add a meal to the ballot…</option>
          ${meals.filter(m => !onBallot.has(m.id)).map(m => html`<option value=${m.id}>${m.emoji} ${m.name}</option>`)}
        </select>
        <button class="btn" disabled=${!add} onClick=${() => { run(() => api('POST', `/api/admin/weeks/${up.weekId}/ballot`, { mealId: Number(add) })); setAdd(''); }}>Add</button>
      </div>
      <button class="btn danger" style="margin-top:10px" onClick=${() => confirm('Throw this ballot away and build a new one from the library? Votes so far are deleted.')
        && run(() => api('POST', `/api/admin/weeks/${up.weekId}/rebuild`), 'New ballot built')}>Rebuild ballot</button>
    </div>`;
}

function Planning({ up, nights, meals, people, run }) {
  const locked = up.status === 'locked';
  const byDay = Object.fromEntries(up.items.map(i => [i.day, i.meal.id]));
  const days = [...new Set([...nights, ...up.items.map(i => i.day)])].sort((a, b) => a - b);
  const winners = winnersOf(up, nights);
  const winnerIds = new Set(winners.map(r => r.mealId));
  const rankOf = new Map(up.results.map((r, i) => [r.mealId, i + 1]));
  const resultOf = id => up.results.find(r => r.mealId === id);
  const planned = up.items.map(i => i.meal.id);
  const notWinners = planned.filter(id => !winnerIds.has(id)).length;
  const plannedOn = new Map(up.items.map(i => [i.meal.id, DAYS[i.day]]));
  const save = (day, mealId) => {
    const next = { ...byDay, [day]: mealId };
    if (!mealId) delete next[day];
    const items = Object.entries(next).map(([d, m]) => ({ day: Number(d), mealId: Number(m) }));
    run(() => api('PUT', `/api/admin/weeks/${up.weekId}/plan`, { items }));
  };
  const score = r => (r.avg === null ? 'no votes' : `${r.avg.toFixed(1)}${r.nopes ? ' 🙅' : ''}`);
  // What a planned meal is, compared with the vote.
  const tag = id => {
    const r = resultOf(id);
    if (!r) return html`<span class="ptag off" title="Wasn't on this week's ballot">not voted on</span>`;
    if (winnerIds.has(id)) return html`<span class="ptag win">🏆 ${ORD(rankOf.get(id))} · ${score(r)}</span>`;
    return html`<span class="ptag">${ORD(rankOf.get(id))} · ${score(r)}</span>`;
  };
  return html`
    <div class="sec"><h3>The vote's winners <small>${weekLabel(up.start)}</small></h3>
      ${winners.length
        ? html`<div class="winners">${winners.map((r, i) => html`<div class="wrow"><span class="rk">${ORD(i + 1)}</span>
            <span class="e">${r.meal.emoji}</span><span class="n">${r.meal.name}</span><span class="s">${score(r)}</span>
            <span class="pd">${plannedOn.has(r.mealId) ? `📅 ${plannedOn.get(r.mealId)}` : 'not planned'}</span></div>`)}</div>`
        : html`<div class="note">Nobody voted, so there are no winners. Pick meals for each night below.</div>`}
      ${!locked && winners.length > 0 && notWinners > 0 && html`<div class="hint">
        ${notWinners === 1 ? '1 night has' : `${notWinners} nights have`} a meal that isn't one of the winners.
        <button class="btn on" style="margin-left:6px" onClick=${() => run(() => api('POST', `/api/admin/weeks/${up.weekId}/suggest`), 'Planned the winners')}>Use the winners</button></div>`}
    </div>
    <div class="sec"><h3>Plan <small>${locked ? '🔒 locked · on the dashboard' : 'swap any night, then lock'}</small></h3>
      ${days.map(d => {
        const id = byDay[d];
        const m = meals.find(x => x.id === id) || up.items.find(i => i.day === d)?.meal;
        return html`<div class="pday-row"><div class="day"><span class="d">${DAYS[d]}</span><span class="e">${m ? m.emoji : '·'}</span>
          ${locked ? html`<span class="n">${m ? m.name : '—'}</span>` : html`
          <select class="in" style="flex:1;margin:0;min-width:0" value=${id ?? ''} onChange=${e => save(d, e.target.value)} aria-label=${`Dinner on ${DAYS[d]}`}>
            <option value="">— nothing planned —</option>
            <optgroup label="Winners">${winners.map(r => html`<option value=${r.mealId}>🏆 ${r.meal.emoji} ${r.meal.name} · ${score(r)}</option>`)}</optgroup>
            <optgroup label="Rest of the vote">${up.results.filter(r => !winnerIds.has(r.mealId)).map(r =>
              html`<option value=${r.mealId}>${rankOf.get(r.mealId)}. ${r.meal.emoji} ${r.meal.name} · ${score(r)}</option>`)}</optgroup>
            <optgroup label="Rest of the library (not voted on)">${meals.filter(x => !rankOf.has(x.id)).map(x => html`<option value=${x.id}>${x.emoji} ${x.name}</option>`)}</optgroup>
          </select>`}</div>
          ${id && html`<div class="pmeta">${tag(id)}</div>`}</div>`;
      })}
      ${locked
        ? html`<button class="cta ghost" onClick=${() => run(() => api('POST', `/api/admin/weeks/${up.weekId}/unlock`))}>Unlock & edit</button>`
        : html`<button class="cta" onClick=${() => run(() => api('POST', `/api/admin/weeks/${up.weekId}/lock`), 'Locked. It\'s on the dashboard.')}>Lock plan</button>
          <div class="row" style="margin-top:8px">
            <button class="btn" onClick=${() => run(() => api('POST', `/api/admin/weeks/${up.weekId}/suggest`), 'Planned the winners')}>Re-suggest from votes</button>
            <button class="btn" onClick=${() => run(() => api('POST', `/api/admin/weeks/${up.weekId}/reopen`), 'Voting reopened')}>Reopen voting</button>
          </div>`}
    </div>
    <div class="sec"><h3>How everyone voted <small>ranked by average</small></h3>
      <${Results} up=${up} people=${people} cutoff=${winners.length} plannedOn=${plannedOn} /></div>`;
}

function Eating({ plan, today, run }) {
  const mark = (day, status) => run(() => api('PUT', `/api/admin/weeks/${plan.weekId}/nights/${day}`, { status }));
  return html`<div class="sec"><h3>This week <small>${weekLabel(plan.start)}${plan.status === 'locked' ? '' : ' · not locked'}</small></h3>
    ${plan.items.map(i => {
      const next = i.status === null ? 'eaten' : i.status === 'eaten' ? 'skipped' : null;
      return html`<div class="day ${i.date === today ? 'today' : ''}">
        <span class="d">${i.date === today ? 'Today' : DAYS[i.day]}</span><span class="e">${i.meal.emoji}</span><span class="n">${i.meal.name}</span>
        <button class="btn ${i.status === 'eaten' ? 'on' : i.status === 'skipped' ? 'off' : ''}" disabled=${i.date > today}
          onClick=${() => mark(i.day, next)}>${i.status === 'eaten' ? '✓ Eaten' : i.status === 'skipped' ? 'Skipped' : 'Eaten?'}</button>
      </div>`;
    })}
    <div class="note">Tap after dinner: Eaten → Skipped → clear. Eaten dinners feed the "forgotten favourites" on future ballots.</div>
  </div>`;
}

/* ---------------- Library ---------------- */

const AGO = [['', 'Never / not sure'], [3, 'This week'], [10, '1–2 weeks ago'], [30, 'About a month ago'], [75, '2–3 months ago'], [180, 'Longer ago']];
const isoDaysAgo = d => { const t = new Date(); t.setDate(t.getDate() - d); return t.toLocaleDateString('en-CA'); };
const sinceText = d => {
  if (!d) return 'never';
  const days = Math.round((new Date() - new Date(d + 'T12:00')) / 86400000);
  return days < 1 ? 'today' : days < 14 ? `${days}d ago` : `${Math.round(days / 7)}w ago`;
};

function Library({ say }) {
  const [meals, setMeals] = useState(null);
  const [open, setOpen] = useState(null);
  const blank = { emoji: '🍽️', picked: false, name: '', ago: '' };
  const [form, setForm] = useState(blank);
  const load = async () => setMeals(await api('GET', '/api/admin/meals'));
  useEffect(() => { load(); }, []);
  if (!meals) return null;
  const run = act(say, load);
  const addMeal = e => {
    e.preventDefault();
    run(() => api('POST', '/api/admin/meals', { name: form.name, emoji: form.emoji, lastEaten: form.ago === '' ? null : isoDaysAgo(Number(form.ago)) }), `Added ${form.name}`);
    setForm(blank);
  };
  const active = meals.filter(m => !m.archived).length;
  return html`
    <div class="sec"><h3>Add a meal</h3>
      <form onSubmit=${addMeal}>
        <div class="row">
          <${EmojiPicker} kind="food" label="Meal emoji" value=${form.emoji} onChange=${emoji => setForm({ ...form, emoji, picked: true })} />
          <input class="in" style="flex:1;margin:0;min-width:0" placeholder="Meal name" required value=${form.name}
            onInput=${e => { const name = e.target.value; setForm({ ...form, name, emoji: form.picked ? form.emoji : guessFoodEmoji(name) ?? '🍽️' }); }} />
        </div>
        <label class="field">Last had it<select value=${form.ago} onChange=${e => setForm({ ...form, ago: e.target.value })}>
          ${AGO.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select></label>
        <button class="cta">Add to library</button>
      </form>
    </div>
    <div class="sec"><h3>Library <small>${active} meals · tap one to edit</small></h3>
      <table>
        <tr><th style="text-align:left">Meal</th><th>Last had</th><th>Times</th><th>Avg</th></tr>
        ${meals.map(m => html`
          <tr class=${m.archived ? 'archived' : ''} onClick=${() => setOpen(open === m.id ? null : m.id)} style="cursor:pointer">
            <td class="m">${m.pinnedBy ? '📌 ' : ''}${m.emoji} ${m.name}</td><td>${sinceText(m.lastEaten)}</td><td>${m.timesEaten}</td>
            <td>${m.avg === null ? '–' : RATINGS[Math.round(m.avg)].e}</td></tr>
          ${open === m.id && html`<tr><td colspan="4" style="text-align:left"><${MealEditor} meal=${m} run=${run} /></td></tr>`}`)}
      </table>
    </div>`;
}

function MealEditor({ meal, run }) {
  const [emoji, setEmoji] = useState(meal.emoji);
  const [name, setName] = useState(meal.name);
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA'));
  const patch = (b, msg) => run(() => api('PATCH', `/api/admin/meals/${meal.id}`, b), msg);
  return html`<div style="padding:6px 0">
    <div class="row">
      <${EmojiPicker} kind="food" label=${`Emoji for ${meal.name}`} value=${emoji} onChange=${setEmoji} />
      <input class="in" style="flex:1;margin:0;min-width:0" value=${name} onInput=${e => setName(e.target.value)} />
      <button class="btn" onClick=${() => patch({ emoji, name }, 'Saved')}>Save</button>
    </div>
    <div class="row" style="margin-top:8px">
      <span class="meta">We had it on</span><input type="date" class="in" style="width:auto;margin:0" value=${date} onInput=${e => setDate(e.target.value)} />
      <button class="btn" onClick=${() => run(() => api('POST', `/api/admin/meals/${meal.id}/eaten`, { date }), 'Logged')}>Log it</button>
    </div>
    <div class="row" style="margin-top:8px">
      <button class="btn" onClick=${() => patch({ pin: !meal.pinnedBy }, meal.pinnedBy ? 'Unpinned' : 'It\'ll be on the next ballot')}>
        ${meal.pinnedBy ? '📌 Unpin' : '📌 Put on next ballot'}</button>
      <button class="btn danger" onClick=${() => patch({ archived: !meal.archived })}>${meal.archived ? 'Restore' : 'Archive'}</button>
    </div>
  </div>`;
}

/* ---------------- Ideas: suggestions from the family ---------------- */

function Ideas({ say, onCount }) {
  const [q, setQ] = useState(null);
  const [lib, setLib] = useState(null);
  const load = async () => {
    const [queue, l] = await Promise.all([api('GET', '/api/admin/suggestions'), api('GET', '/api/library')]);
    setQ(queue); setLib(l); onCount(queue.waiting.length);
  };
  useEffect(() => { load(); }, []);
  if (!q || !lib) return null;
  const run = act(say, load);
  return html`
    <div class="sec"><h3>Waiting for you ${q.waiting.length > 0 && html`<small>oldest first</small>`}</h3>
      ${q.waiting.length
        ? q.waiting.map(s => html`<${IdeaCard} key=${s.id} s=${s} lib=${lib} run=${run} />`)
        : html`<div class="note">Nothing waiting. When someone suggests a meal from their 📚 Library screen, it shows up here.</div>`}
    </div>
    ${q.recent.length > 0 && html`<div class="sec"><h3>Lately <small>last 30 days</small></h3>
      ${q.recent.map(s => html`<div class="lrow"><span class="e">${s.emoji}</span><span class="n">${s.name}
        <div class="meta">${s.by.avatar} ${s.by.name} · ${s.status === 'added' ? (s.onBallot ? 'added, on the next ballot' : 'added') : 'not this time'}${s.reason ? ` · “${s.reason}”` : ''}</div></span></div>`)}
    </div>`}`;
}

function IdeaCard({ s, lib, run }) {
  const [name, setName] = useState(s.name);
  const [emoji, setEmoji] = useState(s.emoji);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const resting = restingMatch(name, lib);
  const decide = (action, body, done) => run(() => api('POST', `/api/admin/suggestions/${s.id}/${action}`, body), done);
  const add = ballot => decide('add', { name, emoji, ballot },
    `${name.trim()} is in the library${ballot ? `, on the next ballot as ${s.by.name}'s pick` : ''}`);
  const restore = ballot => decide('restore', { mealId: resting.id, ballot }, `${resting.name} is back${ballot ? ' and on the next ballot' : ''}`);
  return html`<div class="qcard">
    <div class="by">From ${s.by.avatar} <b>${s.by.name}</b> · ${ago(s.createdAt)}</div>
    ${s.note && html`<div class="qnote">“${s.note}”</div>`}
    <div class="row" style="margin-top:8px">
      <${EmojiPicker} kind="food" label=${`Emoji for ${s.name}`} value=${emoji} onChange=${setEmoji} />
      <input class="in" style="flex:1;margin:0;min-width:0" maxLength="60" aria-label="Meal name" value=${name} onInput=${e => setName(e.target.value)} />
    </div>
    <${MatchHint} name=${name} lib=${lib} parent />
    ${declining
      ? html`<input class="in" style="margin-top:8px" maxLength="200" placeholder=${`Why not? (optional, only ${s.by.name} sees this)`}
          value=${reason} onInput=${e => setReason(e.target.value)} />
        <div class="qbtns"><button class="btn danger" onClick=${() => decide('decline', { reason }, `Told ${s.by.name}: not this time`)}>Not this time</button>
          <button class="btn" onClick=${() => setDeclining(false)}>Cancel</button></div>`
      : html`<div class="qbtns">
          ${resting
            ? html`<button class="btn on" onClick=${() => restore(false)}>♻️ Bring back ${resting.name}</button>
                <button class="btn" onClick=${() => restore(true)}>♻️ + next ballot</button>`
            : html`<button class="btn on" onClick=${() => add(false)}>Add</button>
                <button class="btn" onClick=${() => add(true)}>Add + next ballot</button>`}
          <button class="btn danger" onClick=${() => setDeclining(true)}>Decline…</button></div>`}
  </div>`;
}

/* ---------------- Family ---------------- */

function Family({ say }) {
  const [people, setPeople] = useState(null);
  const [open, setOpen] = useState(null);
  const blank = { name: '', avatar: '🙂', isParent: false };
  const [form, setForm] = useState(blank);
  const load = async () => setPeople(await api('GET', '/api/admin/people'));
  useEffect(() => { load(); }, []);
  if (!people) return null;
  const run = act(say, load);
  return html`
    <div class="sec"><h3>Family <small><a href="/admin/cards" target="_blank">🖨️ Print all cards + fridge code</a></small></h3>
      ${people.map(p => html`
        <div class="day" style="cursor:pointer" onClick=${() => setOpen(open === p.id ? null : p.id)}>
          <span class="e">${p.avatar}</span><span class="n">${p.name}</span>${p.isParent && html`<span class="chip">parent</span>`}</div>
        ${open === p.id && html`<${PersonEditor} p=${p} run=${run} say=${say} />`}`)}
    </div>
    <div class="sec"><h3>Add someone</h3>
      <form onSubmit=${e => { e.preventDefault(); run(() => api('POST', '/api/admin/people', form), `Added ${form.name}. Print their card.`); setForm(blank); }}>
        <div class="row">
          <${EmojiPicker} kind="people" label="Their emoji" value=${form.avatar} onChange=${avatar => setForm({ ...form, avatar })} />
          <input class="in" style="flex:1;margin:0;min-width:0" placeholder="Name" required value=${form.name} onInput=${e => setForm({ ...form, name: e.target.value })} />
        </div>
        <label class="row" style="margin-top:10px;font-size:14px"><input type="checkbox" checked=${form.isParent} onChange=${e => setForm({ ...form, isParent: e.target.checked })} /> Parent (can run the vote and the plan)</label>
        <button class="cta">Add</button>
      </form>
    </div>`;
}

function PersonEditor({ p, run, say }) {
  const [name, setName] = useState(p.name);
  const [avatar, setAvatar] = useState(p.avatar);
  const [link, setLink] = useState(null);
  // Their sign-in link (what their card's QR holds), for texting it instead of handing over the card.
  const sendLink = async () => {
    try {
      const { url } = await api('GET', `/api/admin/people/${p.id}/link`);
      setLink(url);
      const text = `${p.name}, open this in your phone's browser to sign in to Dinner vote:`;
      if (navigator.share) {
        try { await navigator.share({ title: 'Dinner vote', text, url }); return; }
        catch (e) { if (e.name === 'AbortError') return; }
      }
      await navigator.clipboard?.writeText(url);
      say('Link copied. Paste it into a message to them.');
    } catch (e) { say(e.message); }
  };
  return html`<div style="padding:4px 0 12px">
    <div class="row">
      <${EmojiPicker} kind="people" label=${`Emoji for ${p.name}`} value=${avatar} onChange=${setAvatar} />
      <input class="in" style="flex:1;margin:0;min-width:0" value=${name} onInput=${e => setName(e.target.value)} />
      <button class="btn" onClick=${() => run(() => api('PATCH', `/api/admin/people/${p.id}`, { name, avatar }), 'Saved')}>Save</button>
    </div>
    <div class="row" style="margin-top:8px">
      <a class="btn" style="text-decoration:none;color:inherit" href=${`/admin/cards?person=${p.id}`} target="_blank">🖨️ Print card</a>
      <button class="btn" onClick=${sendLink}>🔗 Send link</button>
      <button class="btn" onClick=${() => confirm(`Make a new card for ${p.name}? Their old card stops working and their phone is signed out.`)
        && run(() => api('POST', `/api/admin/people/${p.id}/new-card`), 'New card made. Print it.')}>New card</button>
      <button class="btn" onClick=${() => run(() => api('PATCH', `/api/admin/people/${p.id}`, { isParent: !p.isParent }))}>${p.isParent ? 'Make kid' : 'Make parent'}</button>
      <button class="btn danger" onClick=${() => confirm(`Remove ${p.name} and their votes?`) && run(() => api('DELETE', `/api/admin/people/${p.id}`), 'Removed')}>Remove</button>
    </div>
    ${link && html`<div class="linkbox">
      <input class="in" readonly value=${link} onFocus=${e => e.target.select()} aria-label=${`Sign-in link for ${p.name}`} />
      <div class="note">This link signs in as ${p.name}, just like their card, so send it only to them. They should open it in Chrome or Safari, not inside a chat app. <b>New card</b> makes it stop working.</div>
    </div>`}
  </div>`;
}

/* ---------------- Settings ---------------- */

function Settings({ say }) {
  const [s, setS] = useState(null);
  const load = async () => setS(await api('GET', '/api/admin/settings'));
  useEffect(() => { load(); }, []);
  if (!s) return null;
  const run = act(say, load);
  const set = patch => setS({ ...s, ...patch });
  const num = (key, label) => html`<label class="field">${label}<input type="number" min="0" max="40" value=${s.ballot[key]}
    onInput=${e => set({ ballot: { ...s.ballot, [key]: Number(e.target.value) } })} /></label>`;
  const save = () => run(() => api('PUT', '/api/admin/settings', { nights: s.nights, ballot: s.ballot, schedule: s.schedule, scheduleEnabled: s.scheduleEnabled }), 'Saved');
  const yaml = `rest:
  - resource: ${s.summaryUrl}
    headers:
      Authorization: "Bearer ${s.haToken}"
    scan_interval: 300
    sensor:
      - name: Dinner tonight
        unique_id: dinner_vote_tonight
        value_template: "{{ value_json.tonight.meal if value_json.tonight else 'Not planned' }}"
        json_attributes: [today, tonight, this_week]
      - name: Dinner vote
        unique_id: dinner_vote_progress
        value_template: "{{ value_json.vote.state if value_json.vote else 'none' }}"
        json_attributes: [vote, suggestions_waiting]`;
  return html`
    <div class="sec"><h3>Weekly schedule</h3>
      <label class="row" style="font-size:15px"><input type="checkbox" checked=${s.scheduleEnabled} onChange=${e => set({ scheduleEnabled: e.target.checked })} />
        Open voting automatically every week</label>
      <div class="row">
        <label class="field" style="flex:1">Opens<select value=${s.schedule.openWeekday} onChange=${e => set({ schedule: { ...s.schedule, openWeekday: Number(e.target.value) } })}>
          ${WEEKDAYS.map((d, i) => html`<option value=${i}>${d}</option>`)}</select></label>
        <label class="field"><input type="time" value=${s.schedule.openTime} onInput=${e => set({ schedule: { ...s.schedule, openTime: e.target.value } })} /></label>
      </div>
      <div class="row">
        <label class="field" style="flex:1">Closes<select value=${s.schedule.closeWeekday} onChange=${e => set({ schedule: { ...s.schedule, closeWeekday: Number(e.target.value) } })}>
          ${WEEKDAYS.map((d, i) => html`<option value=${i}>${d}</option>`)}</select></label>
        <label class="field"><input type="time" value=${s.schedule.closeTime} onInput=${e => set({ schedule: { ...s.schedule, closeTime: e.target.value } })} /></label>
      </div>
      <div class="note">Both are the last such day before the Monday the plan starts.</div>
      <label class="field">Nights to plan</label>
      <div class="row" style="margin-top:6px">${DAYS.map((d, i) => html`<button class="btn ${s.nights.includes(i) ? 'on' : ''}"
        onClick=${() => set({ nights: s.nights.includes(i) ? s.nights.filter(n => n !== i) : [...s.nights, i].sort() })}>${d}</button>`)}</div>
    </div>
    <div class="sec"><h3>Ballot mix</h3>
      ${num('size', 'Meals on the ballot')}
      <div class="row">${num('fav', '⭐ Favourites')}${num('forgot', '🕰️ Forgotten')}${num('fresh', '🆕 Never tried')}</div>
      <div class="note">Pinned meals always go on first. Anything eaten or planned in the last ${s.ballot.recentDays} days is left out (unless it was skipped). Any spots left are filled with the best-rated of the rest.</div>
      <button class="cta" onClick=${save}>Save schedule & ballot</button>
    </div>
    <div class="sec"><h3>Home Assistant</h3>
      <div class="note">Add this to <code>configuration.yaml</code> and restart HA. It creates <code>sensor.dinner_tonight</code> and <code>sensor.dinner_vote</code>. The vote attribute has progress, who's still voting and the leaderboard.</div>
      <pre>${yaml}</pre>
      <div class="row"><button class="btn" onClick=${() => navigator.clipboard?.writeText(yaml).then(() => say('Copied'))}>Copy</button>
        <button class="btn danger" onClick=${() => confirm('Make a new token? HA stops updating until you paste the new one in.') && run(() => api('PUT', '/api/admin/settings', { rotateHaToken: true }), 'New token made')}>New token</button></div>
    </div>`;
}

document.body.classList.add('wide');
render(html`<${Admin} />`, document.getElementById('app'));
