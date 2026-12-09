// The student's time zone, and their wall clock in it.

/** The first of these that's a time zone this runtime knows, else UTC. */
export function safeTimeZone(...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c !== "string" || !c || c.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(c)) continue;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: c });
      return c;
    } catch {
      /* not a zone this runtime knows */
    }
  }
  return "UTC";
}

/**
 * The student's wall clock, as a UTC timestamp: what their clock reads now, in `tz`. Schoology's dates ("2026-12-04
 * 23:59:00") are wall-clock times too, read as UTC (askTools' dueMs), so "today" and "due tomorrow" line up with them.
 */
export function wallClock(ms: number, tz: string): number {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    const v = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) + (ms % 1000);
    return Number.isFinite(v) ? v : ms;
  } catch { return ms; }
}

/** Seconds since 1970, as session and cookie lifetimes count them. */
export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
