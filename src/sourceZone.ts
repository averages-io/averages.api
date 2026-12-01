import { getMe } from "./schoology.ts";
import type { SessionData } from "./session.ts";

/**
 * Schoology sends due dates as clock times with no zone ("2026-12-04 23:59:00"): the time in the zone set on the
 * student's own Schoology account (its tz_name). This is that zone, so a due date becomes the right moment and each
 * device then shows it in its own time. Read from /users/me once and kept a while per student. When the account has
 * no zone, or Schoology can't be asked, `fallback` (the zone the app sent) is used, as before.
 */
const KEEP_MS = 12 * 60 * 60 * 1000;
const MOST = 5000;
const ZONES = new Map<string, { tz: string; at: number }>();

export function knownZone(tz: unknown): string | null {
  if (typeof tz !== "string" || !tz || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

export async function schoologyZone(session: SessionData, fallback: string, now = Date.now()): Promise<string> {
  const kept = ZONES.get(session.uid);
  if (kept && now - kept.at < KEEP_MS) return kept.tz || fallback;
  try {
    // an account with no zone is kept too ("": use the fallback), so it isn't asked again on every request
    const tz = knownZone((await getMe(session) as { tz_name?: unknown })?.tz_name) ?? "";
    if (ZONES.size >= MOST) ZONES.clear();
    ZONES.set(session.uid, { tz, at: now });
    return tz || fallback;
  } catch {
    return fallback;
  }
}

/** For tests: forget every kept zone. */
export function forgetZones(): void {
  ZONES.clear();
}
