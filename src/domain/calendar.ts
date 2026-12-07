// Local-calendar helpers. Dates are 'YYYY-MM-DD' strings in the server's time zone (set TZ).
// A "week" is identified by its Monday.

export type Ymd = string;

const pad = (n: number) => String(n).padStart(2, '0');

export function ymd(d: Date): Ymd {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseYmd(s: Ymd): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: Ymd, n: number): Ymd {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

/** Whole days from a to b (b - a), immune to DST shifts. */
export function daysBetween(a: Ymd, b: Ymd): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** Monday on or before the given date. */
export function weekStartOf(s: Ymd): Ymd {
  const dow = parseYmd(s).getDay(); // 0 = Sun
  return addDays(s, -((dow + 6) % 7));
}

/** The Monday strictly after today: the week the family is (or will be) voting on. */
export function upcomingWeekStart(now: Date): Ymd {
  return addDays(weekStartOf(ymd(now)), 7);
}

export type Schedule = {
  /** 0 = Sunday … 6 = Saturday */
  openWeekday: number;
  openTime: string; // 'HH:MM'
  closeWeekday: number;
  closeTime: string;
};

export const DEFAULT_SCHEDULE: Schedule = { openWeekday: 4, openTime: '18:00', closeWeekday: 0, closeTime: '12:00' };

/** The last <weekday> at <time> strictly before the Monday the week starts. */
function before(weekStart: Ymd, weekday: number, time: string): Date {
  const back = (1 - weekday + 7) % 7 || 7;
  const d = parseYmd(addDays(weekStart, -back));
  const [h, m] = time.split(':').map(Number);
  d.setHours(h, m, 0, 0);
  return d;
}

export const voteOpensAt = (weekStart: Ymd, s: Schedule) => before(weekStart, s.openWeekday, s.openTime);
export const voteClosesAt = (weekStart: Ymd, s: Schedule) => before(weekStart, s.closeWeekday, s.closeTime);

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
