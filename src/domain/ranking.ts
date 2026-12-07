// Turns ratings into a leaderboard and a suggested plan.
// Ratings: 0 Nope · 1 Meh · 2 Yes · 3 Love it. Nope is not a veto, only a 0 (and is surfaced as 🙅).

export type Rating = 0 | 1 | 2 | 3;
export const isRating = (v: unknown): v is Rating => v === 0 || v === 1 || v === 2 || v === 3;

export type Ranked = {
  mealId: number;
  /** Mean rating among the people who have rated it (0–3); null = no ratings yet. */
  avg: number | null;
  sum: number;
  count: number;
  nopes: number;
};

/**
 * Ranks by average rating, so a meal isn't ahead just because more people have reached it
 * in their deck yet. Ties: more ratings, then longest since eaten.
 */
export function rank(
  items: { mealId: number; daysSince: number | null }[],
  votes: { mealId: number; rating: number }[],
): Ranked[] {
  const since = new Map(items.map(i => [i.mealId, i.daysSince ?? 1e9]));
  const rows = items.map(({ mealId }) => {
    const rs = votes.filter(v => v.mealId === mealId).map(v => v.rating);
    const sum = rs.reduce((a, b) => a + b, 0);
    return { mealId, sum, count: rs.length, nopes: rs.filter(r => r === 0).length, avg: rs.length ? sum / rs.length : null };
  });
  return rows.sort((a, b) =>
    (b.avg ?? -1) - (a.avg ?? -1) || b.count - a.count || since.get(b.mealId)! - since.get(a.mealId)! || a.mealId - b.mealId);
}

/** Best meals go to the earliest nights. `nights` are day offsets from Monday (0–6). */
export function proposePlan(ranked: Ranked[], nights: number[]): { day: number; mealId: number }[] {
  return [...nights].sort((a, b) => a - b).slice(0, ranked.length).map((day, i) => ({ day, mealId: ranked[i].mealId }));
}
