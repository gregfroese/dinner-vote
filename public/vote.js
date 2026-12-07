// The family-member app: swipe to rate this week's ballot (left/right, distance = strength).
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, html, render, RATINGS, DAYS, Reason, lastHad, weekLabel, when, untilText, hue } from './common.js';
import { EmojiPicker } from './emoji.js';
import { Library } from './library.js';

function App() {
  const [st, setSt] = useState({ loading: true });
  const [toast, setToast] = useState(null);
  const say = msg => { setToast(msg); setTimeout(() => setToast(null), 3000); };

  const load = async () => {
    try {
      setSt({ me: await api('GET', '/api/me') });
    } catch (e) {
      if (e.status === 401) setSt({ signedOut: true, setUp: (await api('GET', '/api/status')).setUp });
      else setSt({ error: e.message });
    }
  };
  useEffect(() => { load(); }, []);
  // #library is the library screen; Back (or the phone's back button) returns to the vote.
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const f = () => { setHash(location.hash); scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  // Pick up changes (voting opened/closed, plan locked) when the phone comes back to the tab.
  useEffect(() => {
    const f = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);

  const rate = async (mealId, rating) => {
    const prev = st.me;
    const items = prev.vote.items.map(i => (i.meal.id === mealId ? { ...i, rating } : i));
    setSt({ me: { ...prev, vote: { ...prev.vote, items } } });
    try {
      await api('PUT', '/api/votes', { mealId, rating });
    } catch (e) {
      say(e.message);
      if (e.status === 409) load(); else setSt({ me: prev });
    }
  };

  let body;
  if (st.loading) body = html`<div class="empty"><div class="big">🍽️</div></div>`;
  else if (st.error) body = html`<${Empty} icon="😵" title="Something went wrong" text=${st.error} />`;
  else if (st.signedOut) body = st.setUp ? html`<${ScanCard} />` : html`<${Setup} onDone=${load} />`;
  else if (hash === '#library') body = html`<${Library} me=${st.me.person} say=${say} />`;
  else body = html`<${Home} me=${st.me} rate=${rate} />`;

  return html`${body}${toast && html`<div class="toast">${toast}</div>`}`;
}

function Empty({ icon, title, text, children }) {
  return html`<div class="empty"><div class="big">${icon}</div><h2>${title}</h2><p>${text}</p>${children}</div>`;
}

function ScanCard() {
  const invalid = new URLSearchParams(location.search).get('card') === 'invalid';
  return invalid
    ? html`<${Empty} icon="🪪" title="That card's been replaced" text="Ask a parent to print you a new card, then scan it." />`
    : html`<${Empty} icon="📷" title="Scan your card" text="Scan your own dinner-vote QR card with this phone. You only need to do it once." />`;
}

function Setup({ onDone }) {
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('🧑');
  const [err, setErr] = useState(null);
  const submit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/setup', { name, avatar }); location.href = '/admin'; } catch (x) { setErr(x.message); }
  };
  return html`<div class="pad">
    <div class="empty" style="padding:24px 0 8px"><div class="big">🍽️</div><h2>Set up dinner vote</h2>
      <p>You'll be the first parent. After this you add the family and print everyone's QR cards.</p></div>
    <form onSubmit=${submit}>
      <label class="field">Your name<input value=${name} onInput=${e => setName(e.target.value)} required autofocus /></label>
      <div class="field">Your emoji</div>
      <div class="row" style="margin-top:6px">
        <${EmojiPicker} kind="people" label="Your emoji" value=${avatar} onChange=${setAvatar} />
        ${['🧔', '👩', '👨', '👵', '👴', '🦸'].map(a =>
          html`<button type="button" class="btn ${a === avatar ? 'on' : ''}" style="font-size:22px" aria-label=${`Use ${a}`} onClick=${() => setAvatar(a)}>${a}</button>`)}</div>
      ${err && html`<p class="note" style="color:#b3261e">${err}</p>`}
      <button class="cta">Start</button>
    </form>
  </div>`;
}

function Home({ me, rate }) {
  const { person, vote, thisWeek } = me;
  const [ideas, setIdeas] = useState(0);
  useEffect(() => { if (person.isParent) api('GET', '/api/suggestions').then(s => setIdeas(s.waiting)).catch(() => {}); }, []);
  const head = sub => html`<div class="head"><div><h1>Hi ${person.name} ${person.avatar}</h1><p>${sub}</p></div>
    <div class="toplinks"><a class="toplink" href="#library">📚 Library</a>
    ${person.isParent && html`<a class="toplink" href="/admin">Parent ⚙️${ideas > 0 && html`<span class="count" aria-label=${`${ideas} ideas waiting`}>${ideas}</span>`}</a>`}</div></div>`;

  if (vote && vote.status === 'voting') {
    const left = vote.items.filter(i => i.rating === null);
    const done = vote.items.length - left.length;
    return html`
      ${head(`${weekLabel(vote.start)} · ${vote.items.length} dinners · closes ${when(vote.closesAt)} (${untilText(vote.closesAt)})`)}
      <div class="prog">${vote.items.map((_, i) => html`<i class=${i < done ? 'f' : ''}></i>`)}</div>
      ${left.length ? html`<${Deck} items=${left} onRate=${rate} />` : html`<${Done} vote=${vote} rate=${rate} />`}
      ${!left.length && html`<${Plan} title="This week" plan=${thisWeek} today=${me.today} />`}`;
  }

  if (vote && vote.status !== 'voting') {
    return html`${head(`${weekLabel(vote.start)} · voting's closed`)}
      ${vote.status === 'locked'
        ? html`<${Plan} title="Next week's dinners" plan=${me.nextPlan} today=${me.today} />`
        : html`<div class="sec"><h3>Votes are in 🗳️</h3><div class="note">A parent is putting next week's plan together.</div></div>`}
      <${Plan} title="This week" plan=${thisWeek} today=${me.today} />`;
  }

  return html`${head(me.nextOpensAt ? `Next vote opens ${when(me.nextOpensAt)}` : 'No vote open right now')}
    ${thisWeek ? html`<${Plan} title="This week" plan=${thisWeek} today=${me.today} />`
      : html`<${Empty} icon="🗓️" title="Nothing to vote on yet" text="You'll be able to vote here as soon as the next vote opens." />`}`;
}

function Plan({ title, plan, today }) {
  if (!plan || !plan.items.length) return null;
  return html`<div class="sec"><h3>${title} <small>${plan.status === 'locked' ? '' : 'not final yet'}</small></h3>
    ${plan.items.map(i => html`<div class="day ${i.date === today ? 'today' : i.date < today ? 'past' : ''}">
      <span class="d">${i.date === today ? 'Today' : DAYS[i.day]}</span><span class="e">${i.meal.emoji}</span><span class="n">${i.meal.name}</span>
      ${i.status === 'eaten' && '✓'}</div>`)}
  </div>`;
}

function Done({ vote, rate }) {
  return html`<div class="pad">
    <h2 style="margin:4px 0">All rated 🎉</h2>
    <div class="saved">✓ Saved. You can change these until ${when(vote.closesAt)}.</div>
    ${vote.items.map(i => html`<div class="rrow"><span class="e">${i.meal.emoji}</span><span class="n">${i.meal.name}</span>
      <span class="faces">${RATINGS.map(r => html`<button class=${i.rating === r.v ? 'on' : ''} title=${r.label}
        onClick=${() => rate(i.meal.id, r.v)}>${r.e}</button>`)}</span></div>`)}
  </div>`;
}

/* ---------- the swipe deck: one axis, how far you drag = how strongly you feel ---------- */
function Deck({ items, onRate }) {
  const cardRef = useRef(null);
  const meterRef = useRef(null);
  const flyRef = useRef(null);
  const [top, next] = items;

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const stamp = card.querySelector('.stamp');
    const w = () => card.offsetWidth;
    const zone = dx => {
      const near = w() * 0.13, far = w() * 0.42;
      return dx < -far ? RATINGS[0] : dx < -near ? RATINGS[1] : dx > far ? RATINGS[3] : dx > near ? RATINGS[2] : null;
    };
    const show = r => {
      stamp.style.opacity = r ? 1 : 0;
      if (r) { stamp.textContent = `${r.e} ${r.label}`; stamp.style.color = r.c; stamp.style.borderColor = r.c; }
      meterRef.current?.querySelectorAll('[data-m]').forEach(m => {
        const on = r && Number(m.dataset.m) === r.v;
        m.classList.toggle('on', !!on);
        m.style.background = on ? r.c : '';
      });
    };
    const fly = (r, dx) => {
      show(r);
      card.style.transition = 'transform .28s ease-in, opacity .28s';
      card.style.transform = `translate(${dx * 3}px,0) rotate(${dx / 12}deg)`;
      card.style.opacity = 0;
      setTimeout(() => { show(null); onRate(top.meal.id, r.v); }, 250);
    };
    flyRef.current = v => fly(RATINGS[v], [-1.2, -0.6, 0.6, 1.2][v] * w() * 0.5);

    let sx = null, last = null;
    const down = e => { sx = e.clientX; last = null; card.setPointerCapture(e.pointerId); card.style.transition = 'none'; };
    const move = e => {
      if (sx === null) return;
      const dx = e.clientX - sx;
      card.style.transform = `translate(${dx}px,0) rotate(${dx / 22}deg)`;
      const r = zone(dx);
      show(r);
      if (r && r.v !== last && navigator.vibrate) navigator.vibrate(8);
      last = r?.v ?? null;
    };
    const up = e => {
      if (sx === null) return;
      const dx = e.clientX - sx;
      sx = null;
      const r = zone(dx);
      if (r) return fly(r, dx);
      show(null);
      card.style.transition = 'transform .25s cubic-bezier(.2,1.4,.4,1)';
      card.style.transform = '';
    };
    card.addEventListener('pointerdown', down);
    card.addEventListener('pointermove', move);
    card.addEventListener('pointerup', up);
    card.addEventListener('pointercancel', up);
    return () => {
      card.removeEventListener('pointerdown', down);
      card.removeEventListener('pointermove', move);
      card.removeEventListener('pointerup', up);
      card.removeEventListener('pointercancel', up);
    };
  }, [top.meal.id]);

  return html`
    <div class="meter" ref=${meterRef}>
      <div data-m="0">🙅 Nope</div><div data-m="1">😐 Meh</div><div class="gap"></div><div data-m="2">😋 Yes</div><div data-m="3">😍 Love</div>
    </div>
    <div class="note center">Drag right for yes, further for love. Left works the same for meh and nope.</div>
    <div class="stage">
      ${next && html`<${Card} key=${'b' + next.meal.id} item=${next} behind />`}
      <${Card} key=${top.meal.id} item=${top} cardRef=${cardRef} />
    </div>
    <div class="rbtns">${RATINGS.map(r => html`<button class="rbtn" onClick=${() => flyRef.current?.(r.v)}>${r.e}<small>${r.label}</small></button>`)}</div>`;
}

function Card({ item, behind, cardRef }) {
  const { meal } = item;
  return html`<div class="mcard ${behind ? 'behind' : ''}" ref=${cardRef}>
    <div class="pic" style=${`background:linear-gradient(160deg,hsl(${hue(meal.id)} 80% 92%),hsl(${hue(meal.id) + 30} 70% 84%))`}>
      ${meal.emoji}<div class="stamp"></div></div>
    <div class="body"><h2>${meal.name}</h2><${Reason} reason=${item.reason} pickedBy=${item.pickedBy} />
      <div class="meta">${lastHad(item.daysSince)}</div></div>
  </div>`;
}

render(html`<${App} />`, document.getElementById('app'));
