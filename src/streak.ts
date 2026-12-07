// The on-time streak shown after turning in work: one number per student, nothing else. Not what was turned in, not
// when, not grades: the app works the streak out from Schoology and saves only the count. Classic mode only; switching to
// Incognito or deleting the account deletes it. Kept in the student's sync store (syncStore.ts) under its own key.

/** What streak.ts needs from the per-student store: read, write, and delete one key (never the whole store). */
export interface StreakStoreLike {
  getRecord(key: string): Promise<string | null>;
  putRecord(key: string, value: string): Promise<void>;
  deleteKey(key: string): Promise<void>;
}

/** Higher than any real streak: a school year is about 180 days. */
export const STREAK_MAX = 10_000;
const streakKey = (uid: string) => `streak:${uid}`;

/** A whole number from 0 to STREAK_MAX, or null for anything else. */
export function cleanStreak(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= STREAK_MAX ? v : null;
}

export async function loadStreak(store: StreakStoreLike, uid: string): Promise<number | null> {
  const raw = await store.getRecord(streakKey(uid));
  return raw === null ? null : cleanStreak(Number(raw));
}

export async function saveStreak(store: StreakStoreLike, uid: string, streak: number): Promise<void> {
  await store.putRecord(streakKey(uid), String(streak));
}

export const deleteStreak = (store: StreakStoreLike, uid: string) => store.deleteKey(streakKey(uid));
