// What a family member sees in the library: the filter groups, without any ratings leaving the server.
import { isForgottenFavourite, type BallotConfig, type MealStat } from './ballot.ts';

export type LibraryStat = Pick<MealStat, 'id' | 'daysSince' | 'timesEaten' | 'avg'> & { name: string };

/** A favourite: the family has actually eaten it, and rates it Yes (2) or better on average. */
export const isFavourite = (m: LibraryStat) => m.timesEaten > 0 && m.avg !== null && m.avg >= 2;

export type LibraryFlags = { favourite: boolean; favRank: number | null; forgotten: boolean };

/** Flags for each meal; favRank orders favourites best first (0 = best), ties by name. */
export function libraryFlags(meals: LibraryStat[], cfg: Pick<BallotConfig, 'forgottenDays'>): Map<number, LibraryFlags> {
  const favs = meals.filter(isFavourite).sort((a, b) => b.avg! - a.avg! || a.name.localeCompare(b.name));
  const rank = new Map(favs.map((m, i) => [m.id, i]));
  return new Map(meals.map(m => [m.id, {
    favourite: rank.has(m.id),
    favRank: rank.get(m.id) ?? null,
    forgotten: isForgottenFavourite(m, cfg),
  }]));
}
