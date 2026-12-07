// Builds a week's ballot from the library: parent pins, forgotten favourites,
// family favourites and something never tried, topped up with the best of the rest.

export type Reason = 'pick' | 'fav' | 'forgot' | 'new' | 'wild';

export type MealStat = {
  id: number;
  /** Days since last eaten (relative to the week being planned); null = never eaten. */
  daysSince: number | null;
  timesEaten: number;
  /** Mean of all past ratings (0–3); null = never rated. */
  avg: number | null;
  /** Person who pinned it for the next ballot, if any. */
  pinnedBy: number | null;
};

export type BallotConfig = {
  size: number;
  fav: number;
  forgot: number;
  fresh: number; // never-tried meals
  /** Meals eaten this recently are left out (unless pinned). */
  recentDays: number;
  /** Favourites must not have been eaten more recently than this. */
  favDays: number;
  /** "Forgotten" means not eaten for at least this long. */
  forgottenDays: number;
};

export const DEFAULT_BALLOT: BallotConfig = {
  size: 10, fav: 4, forgot: 3, fresh: 1, recentDays: 14, favDays: 21, forgottenDays: 56,
};

export type BallotItem = { mealId: number; reason: Reason; pickedBy: number | null };

/** Unknown ratings count as a lukewarm 1.5 so new meals neither win nor vanish. */
const score = (m: MealStat) => m.avg ?? 1.5;

/** A forgotten favourite: eaten before, liked well enough, and not had for `forgottenDays`. Ballots and the library share this rule. */
export const isForgottenFavourite = (m: Pick<MealStat, 'timesEaten' | 'daysSince' | 'avg'>, cfg: Pick<BallotConfig, 'forgottenDays'>) =>
  m.timesEaten > 0 && (m.daysSince ?? 0) >= cfg.forgottenDays && (m.avg ?? 1.5) >= 1.5;

/** Deterministic per-week tie-breaker so equal meals rotate between weeks. */
function jitter(id: number, seed: number): number {
  let h = (id * 2654435761 + seed * 40503) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822507) >>> 0; h ^= h >>> 13;
  return h / 2 ** 32;
}

export function buildBallot(meals: MealStat[], cfg: BallotConfig, seed: number): BallotItem[] {
  const out: BallotItem[] = [];
  const taken = new Set<number>();
  const add = (m: MealStat, reason: Reason) => {
    if (out.length >= cfg.size || taken.has(m.id)) return;
    taken.add(m.id);
    out.push({ mealId: m.id, reason, pickedBy: reason === 'pick' ? m.pinnedBy : null });
  };
  const free = (m: MealStat) => !taken.has(m.id);
  const notRecent = (m: MealStat) => m.daysSince === null || m.daysSince >= cfg.recentDays;
  const byBest = (a: MealStat, b: MealStat) =>
    score(b) - score(a) || (b.daysSince ?? 1e9) - (a.daysSince ?? 1e9) || jitter(a.id, seed) - jitter(b.id, seed);

  for (const m of meals.filter(m => m.pinnedBy !== null)) add(m, 'pick');

  meals
    .filter(m => free(m) && isForgottenFavourite(m, cfg))
    .sort(byBest).slice(0, cfg.forgot).forEach(m => add(m, 'forgot'));

  meals
    .filter(m => free(m) && m.timesEaten > 0 && (m.daysSince ?? 0) >= cfg.favDays)
    .sort(byBest).slice(0, cfg.fav).forEach(m => add(m, 'fav'));

  meals
    .filter(m => free(m) && m.timesEaten === 0 && notRecent(m))
    .sort((a, b) => jitter(a.id, seed) - jitter(b.id, seed)).slice(0, cfg.fresh).forEach(m => add(m, 'new'));

  // Top up: best non-recent meals first, then anything left if the library is small.
  const label = (m: MealStat): Reason => (m.timesEaten === 0 ? 'new' : 'wild');
  meals.filter(m => free(m) && notRecent(m)).sort(byBest).forEach(m => add(m, label(m)));
  meals.filter(free).sort(byBest).forEach(m => add(m, label(m)));

  return out;
}
