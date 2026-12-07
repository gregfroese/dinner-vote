import { h, render } from 'preact';
import htm from 'htm';

export const html = htm.bind(h);
export { render };

export const RATINGS = [
  { v: 0, e: '🙅', label: 'Nope', c: 'var(--nope)' },
  { v: 1, e: '😐', label: 'Meh', c: 'var(--meh)' },
  { v: 2, e: '😋', label: 'Yes', c: 'var(--yes)' },
  { v: 3, e: '😍', label: 'Love it', c: 'var(--love)' },
];

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || `Error ${res.status}`);
  return data;
}

export function Reason({ reason, pickedBy }) {
  const map = {
    fav: ['fav', '⭐ Family favourite'],
    forgot: ['forgot', '🕰️ Forgotten favourite'],
    new: ['new', '🆕 Never tried'],
    pick: ['pick', pickedBy ? `📌 ${pickedBy} added this` : '📌 Parent pick'],
    wild: ['', '🎲 Wildcard'],
  };
  const [cls, text] = map[reason] || map.wild;
  return html`<span class="chip ${cls}">${text}</span>`;
}

export const lastHad = d =>
  d === null || d === undefined ? 'Never had it' : d < 1 ? 'Had it today' : d < 7 ? `Last had: ${d} day${d === 1 ? '' : 's'} ago`
    : d < 14 ? 'Last had: last week' : `Last had: ${Math.round(d / 7)} weeks ago`;

export const weekLabel = start =>
  `Week of ${new Date(start + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;

export const when = iso =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export function untilText(iso) {
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return 'closed';
  const h = Math.floor(ms / 3600_000);
  return h >= 48 ? `${Math.round(h / 24)} days left` : h >= 1 ? `${h}h left` : `${Math.max(1, Math.round(ms / 60_000))} min left`;
}

/** Stable pastel per meal for the card art. */
export const hue = id => (id * 67) % 360;
