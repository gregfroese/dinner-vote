// The whole app's behaviour: people & cards, the meal library, and the weekly
// vote → plan → eaten lifecycle. The HTTP layer only translates requests into calls here.
import { createHash, randomBytes } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import { tx, type DB } from './db.ts';
import {
  addDays, daysBetween, parseYmd, upcomingWeekStart, voteClosesAt, voteOpensAt, weekStartOf, ymd,
  DEFAULT_SCHEDULE, type Schedule, type Ymd,
} from './domain/calendar.ts';
import { buildBallot, DEFAULT_BALLOT, type BallotConfig, type MealStat, type Reason } from './domain/ballot.ts';
import { isRating, proposePlan, rank, type Ranked } from './domain/ranking.ts';
import { libraryFlags } from './domain/library.ts';

export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function fail(status: number, msg: string): never { throw new AppError(status, msg); }

export type Settings = {
  /** Nights to plan, as offsets from Monday (0–6). */
  nights: number[];
  ballot: BallotConfig;
  schedule: Schedule;
  /** Off until a parent has a library ready; until then voting only opens by hand. */
  scheduleEnabled: boolean;
  /** Bearer token Home Assistant uses for /api/ha/summary. */
  haToken: string;
};

export type Person = { id: number; name: string; avatar: string; isParent: boolean };
export type Meal = { id: number; name: string; emoji: string; notes: string; archived: boolean; pinnedBy: number | null; suggestedBy: number | null };
export type MealWithStats = Meal & { lastEaten: Ymd | null; timesEaten: number; avg: number | null };
type WeekRow = { id: number; start_date: Ymd; status: 'voting' | 'closed' | 'locked'; closes_at: string };

export type Suggestion = {
  id: number; name: string; emoji: string; note: string; status: 'waiting' | 'added' | 'declined';
  reason: string | null; mealId: number | null; onBallot: boolean; createdAt: string; decidedAt: string | null;
  by: { id: number; name: string; avatar: string };
};
/** How many suggestions a kid can have waiting at once. */
export const SUGGESTION_LIMIT = 3;
/** Decided suggestions stay listed this long. */
const DECIDED_DAYS = 30;
const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

const newToken = () => randomBytes(24).toString('base64url');
const hash = (t: string) => createHash('sha256').update(t).digest('hex');

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/**
 * An avatar or meal emoji: exactly one emoji (flags, skin tones, families and keycaps count as one).
 * Missing or blank gives the fallback; anything else is refused.
 */
export function emojiOr(value: unknown, fallback: string): string {
  if (value === undefined || value === null) return fallback;
  const t = String(value).trim();
  if (!t) return fallback;
  const one = [...graphemes.segment(t)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(t);
  return one ? t : fail(400, 'Pick a single emoji');
}

export class Dinner {
  db: DB;
  now: () => Date;

  constructor(db: DB, now: () => Date = () => new Date()) {
    this.db = db;
    this.now = now;
  }

  private all<T>(sql: string, ...p: SQLInputValue[]): T[] { return this.db.prepare(sql).all(...p) as T[]; }
  private one<T>(sql: string, ...p: SQLInputValue[]): T | undefined { return this.db.prepare(sql).get(...p) as T | undefined; }
  private run(sql: string, ...p: SQLInputValue[]) { return this.db.prepare(sql).run(...p); }
  private today(): Ymd { return ymd(this.now()); }

  /* ---------------- settings ---------------- */

  settings(): Settings {
    const stored = Object.fromEntries(
      this.all<{ key: string; value: string }>('select key, value from settings').map(r => [r.key, JSON.parse(r.value)]),
    );
    if (!stored.haToken) {
      stored.haToken = newToken();
      this.run('insert into settings (key, value) values (?, ?)', 'haToken', JSON.stringify(stored.haToken));
    }
    return {
      nights: stored.nights ?? [0, 1, 2, 3, 4],
      ballot: { ...DEFAULT_BALLOT, ...stored.ballot },
      schedule: { ...DEFAULT_SCHEDULE, ...stored.schedule },
      scheduleEnabled: stored.scheduleEnabled ?? false,
      haToken: stored.haToken,
    };
  }

  updateSettings(patch: Partial<Omit<Settings, 'haToken'>> & { rotateHaToken?: boolean }): Settings {
    const cur = this.settings();
    const next: Settings = {
      nights: patch.nights ?? cur.nights,
      ballot: { ...cur.ballot, ...patch.ballot },
      schedule: { ...cur.schedule, ...patch.schedule },
      scheduleEnabled: patch.scheduleEnabled ?? cur.scheduleEnabled,
      haToken: patch.rotateHaToken ? newToken() : cur.haToken,
    };
    if (!next.nights.length || next.nights.some(d => !Number.isInteger(d) || d < 0 || d > 6)) fail(400, 'Pick at least one night');
    if (next.ballot.size < 1 || next.ballot.size > 40) fail(400, 'Ballot size must be 1–40');
    const time = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!time.test(next.schedule.openTime) || !time.test(next.schedule.closeTime)) fail(400, 'Times must be HH:MM');
    tx(this.db, () => {
      for (const [k, v] of Object.entries(next)) {
        this.run('insert into settings (key, value) values (?, ?) on conflict(key) do update set value = excluded.value', k, JSON.stringify(v));
      }
    });
    return next;
  }

  /* ---------------- people & identity ---------------- */

  hasPeople(): boolean { return !!this.one('select 1 from people limit 1'); }

  private toPerson = (r: { id: number; name: string; avatar: string; is_parent: number }): Person =>
    ({ id: r.id, name: r.name, avatar: r.avatar, isParent: !!r.is_parent });

  /** First run only: creates the first parent and signs them in. */
  setup(name: string, avatar: string): { person: Person; session: string } {
    return tx(this.db, () => {
      if (this.hasPeople()) fail(409, 'Already set up');
      const person = this.addPerson({ name, avatar, isParent: true });
      return { person, session: this.startSession(person.id) };
    });
  }

  private startSession(personId: number): string {
    const s = newToken();
    this.run('insert into sessions (token_hash, person_id) values (?, ?)', hash(s), personId);
    return s;
  }

  /** Scanning a personal card: exchanges the card token for a long-lived session. */
  join(cardToken: string): { person: Person; session: string } | null {
    const r = this.one<any>('select * from people where card_token = ?', cardToken);
    return r ? { person: this.toPerson(r), session: this.startSession(r.id) } : null;
  }

  personForSession(session: string | undefined): Person | null {
    if (!session) return null;
    const r = this.one<any>('select p.* from sessions s join people p on p.id = s.person_id where s.token_hash = ?', hash(session));
    return r ? this.toPerson(r) : null;
  }

  people(): (Person & { cardToken: string })[] {
    return this.all<any>('select * from people order by is_parent desc, id').map(r => ({ ...this.toPerson(r), cardToken: r.card_token }));
  }

  /** The card's secret, to send someone their sign-in link instead of the printed card. */
  cardToken(id: number): string {
    return this.one<any>('select card_token from people where id = ?', id)?.card_token ?? fail(404, 'No such person');
  }

  addPerson(p: { name: string; avatar?: string; isParent?: boolean }): Person {
    const name = p.name?.trim() || fail(400, 'Name is required');
    const avatar = emojiOr(p.avatar, '🙂');
    const r = this.run('insert into people (name, avatar, is_parent, card_token) values (?, ?, ?, ?)',
      name, avatar, p.isParent ? 1 : 0, newToken());
    return { id: Number(r.lastInsertRowid), name, avatar, isParent: !!p.isParent };
  }

  updatePerson(id: number, p: { name?: string; avatar?: string; isParent?: boolean }): void {
    const cur = this.one<any>('select * from people where id = ?', id) ?? fail(404, 'No such person');
    if (p.isParent === false && cur.is_parent && this.all('select 1 from people where is_parent = 1').length === 1) {
      fail(400, 'Keep at least one parent');
    }
    this.run('update people set name = ?, avatar = ?, is_parent = ? where id = ?',
      p.name?.trim() || cur.name, (p.avatar === cur.avatar ? cur.avatar : emojiOr(p.avatar, cur.avatar)), p.isParent === undefined ? cur.is_parent : p.isParent ? 1 : 0, id);
  }

  /** Lost phone / lost card: new card token, and every phone signed in as them is signed out. */
  newCard(id: number): void {
    tx(this.db, () => {
      if (!this.run('update people set card_token = ? where id = ?', newToken(), id).changes) fail(404, 'No such person');
      this.run('delete from sessions where person_id = ?', id);
    });
  }

  removePerson(id: number): void {
    const cur = this.one<any>('select * from people where id = ?', id) ?? fail(404, 'No such person');
    if (cur.is_parent && this.all('select 1 from people where is_parent = 1').length === 1) fail(400, 'Keep at least one parent');
    this.run('delete from people where id = ?', id);
  }

  /* ---------------- meal library ---------------- */

  meals(opts: { asOf?: Ymd; includeArchived?: boolean } = {}): MealWithStats[] {
    const asOf = opts.asOf ?? addDays(this.today(), 1);
    return this.all<any>(`
      select m.*,
        (select max(eaten_on) from history h where h.meal_id = m.id and h.eaten_on < ?1) as last_eaten,
        (select count(*) from history h where h.meal_id = m.id and h.eaten_on < ?1) as times,
        (select avg(v.rating) from votes v join weeks w on w.id = v.week_id
           where v.meal_id = m.id and w.start_date < ?1) as avg
      from meals m ${opts.includeArchived ? '' : 'where m.archived = 0'}
      order by m.archived, lower(m.name)`, asOf)
      .map(r => ({
        id: r.id, name: r.name, emoji: r.emoji, notes: r.notes, archived: !!r.archived, pinnedBy: r.pinned_by,
        suggestedBy: r.suggested_by, lastEaten: r.last_eaten, timesEaten: r.times, avg: r.avg,
      }));
  }

  addMeal(m: { name: string; emoji?: string; notes?: string; lastEaten?: Ymd | null; suggestedBy?: number }): number {
    const name = m.name?.trim() || fail(400, 'Name is required');
    const emoji = emojiOr(m.emoji, '🍽️');
    return tx(this.db, () => {
      const id = Number(this.run('insert into meals (name, emoji, notes, suggested_by) values (?, ?, ?, ?)',
        name, emoji, m.notes?.trim() ?? '', m.suggestedBy ?? null).lastInsertRowid);
      if (m.lastEaten) this.logEaten(id, m.lastEaten);
      return id;
    });
  }

  updateMeal(id: number, m: { name?: string; emoji?: string; notes?: string; archived?: boolean; pinnedBy?: number | null }): void {
    const cur = this.one<any>('select * from meals where id = ?', id) ?? fail(404, 'No such meal');
    this.run('update meals set name = ?, emoji = ?, notes = ?, archived = ?, pinned_by = ? where id = ?',
      m.name?.trim() || cur.name, (m.emoji === cur.emoji ? cur.emoji : emojiOr(m.emoji, cur.emoji)), m.notes ?? cur.notes,
      m.archived === undefined ? cur.archived : m.archived ? 1 : 0,
      m.pinnedBy === undefined ? cur.pinned_by : m.pinnedBy, id);
  }

  /** Record a dinner eaten outside a plan (e.g. back-filling history when starting out). */
  logEaten(mealId: number, date: Ymd): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, 'Date must be YYYY-MM-DD');
    this.one('select 1 from meals where id = ?', mealId) ?? fail(404, 'No such meal');
    this.run('insert into history (meal_id, eaten_on) values (?, ?)', mealId, date);
  }

  /* ---------------- the library for everyone, and suggestions ---------------- */

  /** What any family member sees: meals, when we last had them, and filter flags. Never ratings. */
  library() {
    const today = this.today();
    const all = this.meals({ includeArchived: true });
    const names = new Map(this.all<any>('select id, name from people').map(p => [p.id as number, p.name as string]));
    const live = all.filter(m => !m.archived).map(m => ({ ...m, daysSince: m.lastEaten ? daysBetween(m.lastEaten, today) : null }));
    const flags = libraryFlags(live, this.settings().ballot);
    return {
      meals: live.map(m => ({
        id: m.id, name: m.name, emoji: m.emoji, daysSince: m.daysSince, ...flags.get(m.id)!,
        suggestedBy: m.suggestedBy === null ? null : names.get(m.suggestedBy) ?? null,
      })),
      // Archived meals, only so "already in the library" hints can offer to bring one back.
      resting: all.filter(m => m.archived).map(({ id, name, emoji }) => ({ id, name, emoji })),
    };
  }

  private suggestionsWhere(where: string, ...p: SQLInputValue[]): Suggestion[] {
    return this.all<any>(`select s.*, p.name as p_name, p.avatar as p_avatar from suggestions s join people p on p.id = s.person_id
      where ${where}`, ...p).map(r => ({
      id: r.id, name: r.name, emoji: r.emoji, note: r.note, status: r.status, reason: r.reason, mealId: r.meal_id,
      onBallot: !!r.on_ballot, createdAt: r.created_at, decidedAt: r.decided_at, by: { id: r.person_id, name: r.p_name, avatar: r.p_avatar },
    }));
  }
  private decidedSince() { return new Date(this.now().getTime() - DECIDED_DAYS * 86400e3).toISOString(); }

  waitingSuggestions(): number {
    return this.one<any>("select count(*) as n from suggestions where status = 'waiting'")!.n;
  }

  /** A family member's own suggestions: waiting ones, and ones decided lately. Newest first. */
  mySuggestions(personId: number): Suggestion[] {
    return this.suggestionsWhere("s.person_id = ? and (s.status = 'waiting' or s.decided_at >= ?) order by s.created_at desc, s.id desc",
      personId, this.decidedSince());
  }

  /** For parents: what's waiting (oldest first) and what was decided lately (newest first). */
  suggestionQueue() {
    return {
      waiting: this.suggestionsWhere("s.status = 'waiting' order by s.created_at, s.id"),
      recent: this.suggestionsWhere("s.status != 'waiting' and s.decided_at >= ? order by s.decided_at desc, s.id desc", this.decidedSince()),
    };
  }

  /** A family member asks for a meal. A parent's goes straight into the library; a kid's waits, up to the limit. */
  suggest(person: Person, b: { name?: unknown; emoji?: unknown; note?: unknown }): Suggestion {
    const name = text(b.name, 60) || fail(400, 'Give the meal a name');
    const emoji = emojiOr(b.emoji, '🍽️');
    const note = text(b.note, 200);
    const now = this.now().toISOString();
    const id = tx(this.db, () => {
      if (person.isParent) {
        const mealId = this.addMeal({ name, emoji, suggestedBy: person.id });
        return this.run(`insert into suggestions (person_id, name, emoji, note, status, meal_id, created_at, decided_at)
          values (?, ?, ?, ?, 'added', ?, ?, ?)`, person.id, name, emoji, note, mealId, now, now).lastInsertRowid;
      }
      const waiting = this.one<any>("select count(*) as n from suggestions where person_id = ? and status = 'waiting'", person.id)!.n;
      if (waiting >= SUGGESTION_LIMIT) fail(400, `You have ${SUGGESTION_LIMIT} ideas waiting. Once a parent looks at them you can send more.`);
      return this.run(`insert into suggestions (person_id, name, emoji, note, status, created_at) values (?, ?, ?, ?, 'waiting', ?)`,
        person.id, name, emoji, note, now).lastInsertRowid;
    });
    return this.suggestionsWhere('s.id = ?', Number(id))[0];
  }

  /**
   * A parent decides a waiting suggestion: add it (name and emoji can be fixed first), bring an archived meal back
   * instead, or decline it with an optional reason. Adding with `ballot` pins it as the suggester's pick.
   */
  decideSuggestion(id: number, action: 'add' | 'restore' | 'decline', b: { name?: unknown; emoji?: unknown; mealId?: unknown; ballot?: unknown; reason?: unknown }): void {
    const s = this.one<any>('select * from suggestions where id = ?', id) ?? fail(404, 'No such suggestion');
    if (s.status !== 'waiting') fail(409, 'A parent has already looked at this one');
    const now = this.now().toISOString();
    tx(this.db, () => {
      if (action === 'decline') {
        this.run("update suggestions set status = 'declined', reason = ?, decided_at = ? where id = ?", text(b.reason, 200) || null, now, id);
        return;
      }
      let mealId: number;
      if (action === 'restore') {
        mealId = Number(b.mealId);
        const meal = this.one<any>('select name, emoji from meals where id = ?', mealId) ?? fail(404, 'No such meal');
        this.run('update meals set archived = 0 where id = ?', mealId);
        this.run('update suggestions set name = ?, emoji = ? where id = ?', meal.name, meal.emoji, id); // it's that meal now
      } else {
        const name = text(b.name, 60) || s.name;
        const emoji = b.emoji === undefined ? s.emoji : emojiOr(b.emoji, s.emoji);
        mealId = this.addMeal({ name, emoji, suggestedBy: s.person_id });
        this.run('update suggestions set name = ?, emoji = ? where id = ?', name, emoji, id);
      }
      if (b.ballot) this.run('update meals set pinned_by = ? where id = ?', s.person_id, mealId);
      this.run("update suggestions set status = 'added', meal_id = ?, on_ballot = ?, decided_at = ? where id = ?", mealId, b.ballot ? 1 : 0, now, id);
    });
  }

  /* ---------------- weeks: lifecycle ---------------- */

  private week(id: number): WeekRow { return this.one<WeekRow>('select * from weeks where id = ?', id) ?? fail(404, 'No such week'); }
  private weekAt(start: Ymd): WeekRow | undefined { return this.one<WeekRow>('select * from weeks where start_date = ?', start); }

  /** Called every minute: opens voting on schedule and closes it when time's up. */
  tick(): void {
    const s = this.settings();
    const now = this.now();
    const target = upcomingWeekStart(now);
    if (s.scheduleEnabled && !this.weekAt(target) && now >= voteOpensAt(target, s.schedule) && this.meals().length > 0) {
      this.createWeek(target);
    }
    for (const w of this.all<WeekRow>("select * from weeks where status = 'voting'")) {
      if (new Date(w.closes_at) <= now) this.closeVoting(w.id);
    }
  }

  /** Parent override: open voting for the upcoming week right now. */
  openVotingNow(): number {
    const target = upcomingWeekStart(this.now());
    const existing = this.weekAt(target);
    if (existing) return existing.id;
    if (!this.meals().length) fail(400, 'Add some meals to the library first');
    return this.createWeek(target);
  }

  private createWeek(start: Ymd): number {
    const s = this.settings();
    const closes = this.lateSafeClose(start, voteClosesAt(start, s.schedule));
    return tx(this.db, () => {
      const id = Number(this.run("insert into weeks (start_date, status, closes_at) values (?, 'voting', ?)",
        start, closes.toISOString()).lastInsertRowid);
      this.fillBallot(id, start, s.ballot);
      return id;
    });
  }

  /**
   * Opening after the scheduled close (by hand, or the server was down): give people up to a day,
   * but no later than Monday noon of the week being planned, and never less than an hour.
   */
  private lateSafeClose(start: Ymd, scheduled: Date): Date {
    const now = this.now().getTime();
    if (scheduled.getTime() > now) return scheduled;
    const mondayNoon = parseYmd(start);
    mondayNoon.setHours(12, 0, 0, 0);
    return new Date(Math.max(now + 3600_000, Math.min(now + 24 * 3600_000, mondayNoon.getTime())));
  }

  private fillBallot(weekId: number, start: Ymd, cfg: BallotConfig): void {
    // A planned dinner counts as recent even before anyone taps Eaten: the next ballot is built on
    // Thursday, before this week's last dinners, and a parent may never tap it. Skipped ones don't count.
    const planned = new Map<number, number>();
    for (const r of this.all<{ meal_id: number; start_date: Ymd; day: number }>(`
      select p.meal_id, w.start_date, p.day from plan_items p join weeks w on w.id = p.week_id
      where w.start_date < ? and w.start_date >= ? and coalesce(p.status, '') != 'skipped'`, start, addDays(start, -cfg.recentDays - 7))) {
      const days = Math.max(0, daysBetween(addDays(r.start_date, r.day), start));
      planned.set(r.meal_id, Math.min(days, planned.get(r.meal_id) ?? Infinity));
    }
    const stats: MealStat[] = this.meals({ asOf: start }).map(m => {
      const eaten = m.lastEaten ? daysBetween(m.lastEaten, start) : null;
      const plan = planned.get(m.id);
      return {
        id: m.id, timesEaten: m.timesEaten, avg: m.avg, pinnedBy: m.pinnedBy,
        daysSince: plan === undefined ? eaten : eaten === null ? plan : Math.min(eaten, plan),
      };
    });
    const seed = daysBetween('2000-01-03', start) / 7;
    buildBallot(stats, cfg, seed).forEach((b, i) =>
      this.run('insert into ballot_items (week_id, meal_id, reason, picked_by, position) values (?, ?, ?, ?, ?)',
        weekId, b.mealId, b.reason, b.pickedBy, i));
    this.run('update meals set pinned_by = null where pinned_by is not null');
  }

  /** Throws away the ballot (and any votes on it) and builds a fresh one from the library. */
  rebuildBallot(weekId: number): void {
    const w = this.week(weekId);
    if (w.status !== 'voting') fail(409, 'Voting is closed');
    tx(this.db, () => {
      this.run('delete from ballot_items where week_id = ?', weekId);
      this.run('delete from plan_items where week_id = ?', weekId); // a plan from the old ballot means nothing now
      this.fillBallot(weekId, w.start_date, this.settings().ballot);
    });
  }

  addToBallot(weekId: number, mealId: number, by: number): void {
    const w = this.week(weekId);
    if (w.status === 'locked') fail(409, 'The plan is locked');
    this.one('select 1 from meals where id = ? and archived = 0', mealId) ?? fail(404, 'No such meal');
    this.run(`insert or ignore into ballot_items (week_id, meal_id, reason, picked_by, position)
      values (?, ?, 'pick', ?, (select coalesce(max(position), -1) + 1 from ballot_items where week_id = ?))`, weekId, mealId, by, weekId);
  }

  removeFromBallot(weekId: number, mealId: number): void {
    if (this.week(weekId).status === 'locked') fail(409, 'The plan is locked');
    tx(this.db, () => {
      this.run('delete from plan_items where week_id = ? and meal_id = ?', weekId, mealId);
      this.run('delete from ballot_items where week_id = ? and meal_id = ?', weekId, mealId);
    });
  }

  vote(personId: number, mealId: number, rating: unknown): void {
    if (!isRating(rating)) fail(400, 'Rating must be 0–3');
    const w = this.one<WeekRow>("select * from weeks where status = 'voting' order by start_date desc limit 1")
      ?? fail(409, 'Voting is closed');
    if (new Date(w.closes_at) <= this.now()) fail(409, 'Voting is closed');
    this.one('select 1 from ballot_items where week_id = ? and meal_id = ?', w.id, mealId) ?? fail(404, 'Not on this week\'s ballot');
    this.run(`insert into votes (week_id, person_id, meal_id, rating) values (?, ?, ?, ?)
      on conflict do update set rating = excluded.rating, updated_at = datetime('now')`, w.id, personId, mealId, rating);
  }

  closeVoting(weekId: number): void {
    const w = this.week(weekId);
    if (w.status !== 'voting') return;
    tx(this.db, () => {
      this.run("update weeks set status = 'closed', closes_at = min(closes_at, ?) where id = ?", this.now().toISOString(), weekId);
      // Always plan from the votes as they stand now: after a reopen the votes may have changed, and a plan
      // kept from before could even hold meals that are no longer on the ballot. Parents edit after this.
      this.suggestPlan(weekId);
    });
  }

  reopenVoting(weekId: number): void {
    const w = this.week(weekId);
    if (w.status === 'locked') fail(409, 'Unlock the plan first');
    const scheduled = voteClosesAt(w.start_date, this.settings().schedule);
    const closes = new Date(Math.max(scheduled.getTime(), this.now().getTime() + 2 * 3600_000));
    this.run("update weeks set status = 'voting', closes_at = ? where id = ?", closes.toISOString(), weekId);
  }

  /** Replaces the plan with the top-ranked meals. */
  suggestPlan(weekId: number): void {
    const w = this.week(weekId);
    if (w.status === 'locked') fail(409, 'The plan is locked');
    const plan = proposePlan(this.ranking(w), this.settings().nights);
    tx(this.db, () => {
      this.run('delete from plan_items where week_id = ?', weekId);
      for (const p of plan) this.run('insert into plan_items (week_id, day, meal_id) values (?, ?, ?)', weekId, p.day, p.mealId);
    });
  }

  setPlan(weekId: number, items: { day: number; mealId: number }[]): void {
    if (this.week(weekId).status === 'locked') fail(409, 'The plan is locked');
    const days = new Set<number>();
    for (const i of items) {
      if (!Number.isInteger(i.day) || i.day < 0 || i.day > 6 || days.has(i.day)) fail(400, 'Each night once, Mon–Sun');
      days.add(i.day);
      this.one('select 1 from meals where id = ?', i.mealId) ?? fail(404, 'No such meal');
    }
    tx(this.db, () => {
      this.run('delete from plan_items where week_id = ?', weekId);
      for (const i of items) this.run('insert into plan_items (week_id, day, meal_id) values (?, ?, ?)', weekId, i.day, i.mealId);
    });
  }

  lock(weekId: number): void {
    const w = this.week(weekId);
    if (w.status === 'voting') this.closeVoting(weekId);
    if (!this.one('select 1 from plan_items where week_id = ?', weekId)) fail(400, 'The plan is empty');
    this.run("update weeks set status = 'locked' where id = ?", weekId);
  }

  unlock(weekId: number): void {
    if (this.week(weekId).status === 'locked') this.run("update weeks set status = 'closed' where id = ?", weekId);
  }

  /** After dinner: eaten (logs history, which feeds "forgotten favourites"), skipped, or cleared. */
  markNight(weekId: number, day: number, status: 'eaten' | 'skipped' | null): void {
    const w = this.week(weekId);
    const item = this.one<{ meal_id: number }>('select meal_id from plan_items where week_id = ? and day = ?', weekId, day)
      ?? fail(404, 'Nothing planned that night');
    if (status !== null && status !== 'eaten' && status !== 'skipped') fail(400, 'Status must be eaten, skipped or null');
    tx(this.db, () => {
      this.run('update plan_items set status = ? where week_id = ? and day = ?', status, weekId, day);
      this.run('delete from history where week_id = ? and day = ?', weekId, day);
      if (status === 'eaten') {
        this.run('insert into history (meal_id, eaten_on, week_id, day) values (?, ?, ?, ?)', item.meal_id, addDays(w.start_date, day), weekId, day);
      }
    });
  }

  /* ---------------- read models ---------------- */

  private ballot(w: WeekRow) {
    return this.all<any>(`select b.meal_id, b.reason, p.name as picked_by from ballot_items b
      left join people p on p.id = b.picked_by where b.week_id = ? order by b.position`, w.id);
  }

  private ranking(w: WeekRow): Ranked[] {
    const meals = new Map(this.meals({ asOf: w.start_date, includeArchived: true }).map(m => [m.id, m]));
    const items = this.ballot(w).map(b => {
      const last = meals.get(b.meal_id)?.lastEaten;
      return { mealId: b.meal_id as number, daysSince: last ? daysBetween(last, w.start_date) : null };
    });
    const votes = this.all<{ meal_id: number; rating: number }>('select meal_id, rating from votes where week_id = ?', w.id);
    return rank(items, votes.map(v => ({ mealId: v.meal_id, rating: v.rating })));
  }

  private mealInfo(): Map<number, MealWithStats> {
    return new Map(this.meals({ includeArchived: true }).map(m => [m.id, m]));
  }

  private planOf(w: WeekRow | undefined, info: Map<number, MealWithStats>) {
    if (!w) return null;
    const items = this.all<any>('select * from plan_items where week_id = ? order by day', w.id).map(p => ({
      day: p.day as number, date: addDays(w.start_date, p.day), status: p.status as 'eaten' | 'skipped' | null,
      meal: pick(info.get(p.meal_id)!),
    }));
    return { weekId: w.id, start: w.start_date, status: w.status, items };
  }

  /** The week being voted on (or just voted on), if any. */
  private upcoming(): WeekRow | undefined {
    return this.weekAt(upcomingWeekStart(this.now()))
      ?? this.one<WeekRow>("select * from weeks where status = 'voting' order by start_date desc limit 1");
  }
  private current(): WeekRow | undefined { return this.weekAt(weekStartOf(this.today())); }

  private progress(w: WeekRow) {
    const total = (this.one<{ n: number }>('select count(*) n from ballot_items where week_id = ?', w.id))!.n;
    const counts = new Map(this.all<{ person_id: number; n: number }>(
      'select person_id, count(*) n from votes where week_id = ? group by person_id', w.id).map(r => [r.person_id, r.n]));
    return this.people().map(p => ({ id: p.id, name: p.name, avatar: p.avatar, rated: counts.get(p.id) ?? 0, of: total }));
  }

  /** What a family member sees on their phone. */
  meView(personId: number) {
    const info = this.mealInfo();
    const w = this.upcoming();
    const today = this.today();
    const s = this.settings();
    let vote = null;
    if (w) {
      const mine = new Map(this.all<{ meal_id: number; rating: number }>(
        'select meal_id, rating from votes where week_id = ? and person_id = ?', w.id, personId).map(v => [v.meal_id, v.rating]));
      vote = {
        weekId: w.id, start: w.start_date, status: w.status, closesAt: w.closes_at,
        items: this.ballot(w).map(b => {
          const m = info.get(b.meal_id)!;
          return {
            meal: pick(m), reason: b.reason as Reason, pickedBy: b.picked_by as string | null,
            daysSince: m.lastEaten ? daysBetween(m.lastEaten, today) : null,
            rating: mine.get(b.meal_id) ?? null,
          };
        }),
      };
    }
    const target = upcomingWeekStart(this.now());
    return {
      vote,
      nextOpensAt: w ? null : s.scheduleEnabled ? voteOpensAt(target, s.schedule).toISOString() : null,
      thisWeek: this.planOf(this.current(), info),
      nextPlan: w && w.status === 'locked' ? this.planOf(w, info) : null,
      today,
    };
  }

  /** What a parent sees: progress, results grid, plan, plus this week's plan. */
  adminView() {
    const info = this.mealInfo();
    const w = this.upcoming();
    const s = this.settings();
    const target = upcomingWeekStart(this.now());
    let upcoming = null;
    if (w) {
      const votes = this.all<{ person_id: number; meal_id: number; rating: number }>(
        'select person_id, meal_id, rating from votes where week_id = ?', w.id);
      const reasons = new Map(this.ballot(w).map(b => [b.meal_id as number, { reason: b.reason as Reason, pickedBy: b.picked_by as string | null }]));
      upcoming = {
        ...this.planOf(w, info)!,
        closesAt: w.closes_at,
        progress: this.progress(w),
        results: this.ranking(w).map(r => ({
          ...r, meal: pick(info.get(r.mealId)!), ...reasons.get(r.mealId),
          ratings: Object.fromEntries(votes.filter(v => v.meal_id === r.mealId).map(v => [v.person_id, v.rating])),
        })),
      };
    }
    return {
      upcoming,
      upcomingStart: target,
      opensAt: voteOpensAt(target, s.schedule).toISOString(),
      scheduleEnabled: s.scheduleEnabled,
      nights: s.nights,
      thisWeek: this.planOf(this.current(), info),
      today: this.today(),
    };
  }

  /** Everything a Home Assistant dashboard needs, in one poll. */
  haSummary() {
    const info = this.mealInfo();
    const today = this.today();
    const cur = this.planOf(this.current(), info);
    const tonight = cur?.status === 'locked' ? cur.items.find(i => i.date === today) ?? null : null;
    const w = this.upcoming();
    let vote = null;
    if (w) {
      const progress = this.progress(w);
      const ranked = this.ranking(w);
      const done = progress.filter(p => p.of > 0 && p.rated === p.of).length;
      const ratingsIn = progress.reduce((a, p) => a + p.rated, 0);
      const ratingsTotal = progress.reduce((a, p) => a + p.of, 0);
      vote = {
        week: w.start_date,
        state: w.status,
        closes: w.closes_at,
        closes_in_hours: w.status === 'voting'
          ? Math.max(0, Math.round((new Date(w.closes_at).getTime() - this.now().getTime()) / 360_000) / 10) : 0,
        done, family: progress.length, ratings_in: ratingsIn, ratings_total: ratingsTotal,
        percent: ratingsTotal ? Math.round((100 * ratingsIn) / ratingsTotal) : 0,
        voters: progress.map(p => ({ name: p.name, avatar: p.avatar, rated: p.rated, of: p.of, done: p.of > 0 && p.rated === p.of })),
        waiting_on: progress.filter(p => p.rated < p.of).map(p => p.name),
        leaderboard: ranked.slice(0, Math.max(5, this.settings().nights.length + 2)).map((r, i) => ({
          rank: i + 1, meal: info.get(r.mealId)!.name, emoji: info.get(r.mealId)!.emoji,
          avg: r.avg === null ? null : Math.round(r.avg * 10) / 10, ratings: r.count, nopes: r.nopes,
          in_plan: i < this.settings().nights.length,
        })),
        plan: w.status === 'voting' ? null : this.planOf(w, info)!.items.map(haItem),
      };
    }
    return {
      today,
      suggestions_waiting: this.waitingSuggestions(),
      tonight: tonight ? { meal: tonight.meal.name, emoji: tonight.meal.emoji, status: tonight.status } : null,
      this_week: cur ? { week: cur.start, locked: cur.status === 'locked', plan: cur.items.map(haItem) } : null,
      vote,
    };
  }
}

const pick = (m: MealWithStats) => ({ id: m.id, name: m.name, emoji: m.emoji });
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const haItem = (i: { day: number; date: Ymd; status: string | null; meal: { name: string; emoji: string } }) =>
  ({ day: DAYS[i.day], date: i.date, meal: i.meal.name, emoji: i.meal.emoji, eaten: i.status === 'eaten' ? true : i.status === 'skipped' ? false : null });
