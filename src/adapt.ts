/**
 * Maps Schoology's API shapes into the exact data shapes Averages.io's pages
 * already render.
 *
 * This is deliberately the ONLY place that knows about both sides. The pages
 * keep their existing sample-data structures untouched (`COURSES`, `HISTORY`,
 * `OVERDUE`, ...), and real data is poured into those same shapes — so the UI
 * needed no rewrite to go from mock to live, and mock mode stays a genuine
 * apples-to-apples preview of the real thing rather than a separate codepath
 * that drifts.
 *
 * Everything here is defensive about missing/oddly-shaped fields: Schoology
 * varies its response nesting by endpoint and district configuration, and a
 * single unexpected null should degrade one course's grade display, not blank
 * the whole page.
 */

import { namesToEmoji } from "./emoji.ts";
import { periodNumber, termScope, type Term } from "./terms.ts";
import { asArray, extOf } from "./util.ts";

/**
 * The muted per-course palette the app already uses (see home.html/courses.html).
 * Assigned by stable hash of the course id so a given course keeps the same
 * color across pages and across sessions, the way the hand-picked sample
 * colors do.
 */
const COURSE_PALETTE = [
  "#a67a22",
  "#5b6ea3",
  "#6b8f5e",
  "#a15c4f",
  "#8a6ba1",
  "#4f8c8a",
  "#8c6f4f",
  "#4f6b8c",
];

export function colorForCourse(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return COURSE_PALETTE[hash % COURSE_PALETTE.length];
}

/**
 * Standard US letter-grade cutoffs with +/- bands. Schoology can carry a
 * per-section custom grading scale; when a section reports its own letter
 * grade we prefer that and only fall back to this.
 */
export function letterFromPct(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return "—";
  if (pct >= 97) return "A+";
  if (pct >= 93) return "A";
  if (pct >= 90) return "A-";
  if (pct >= 87) return "B+";
  if (pct >= 83) return "B";
  if (pct >= 80) return "B-";
  if (pct >= 77) return "C+";
  if (pct >= 73) return "C";
  if (pct >= 70) return "C-";
  if (pct >= 67) return "D+";
  if (pct >= 63) return "D";
  if (pct >= 60) return "D-";
  return "F";
}

/**
 * Standard unweighted 4.0 scale — same cutoffs `grades.html`'s own
 * client-side `GPA_SCALE` uses for its (current-grade) Estimated GPA, kept
 * here so the server-side Projected GPA below uses an identical mapping
 * rather than a second hand-typed copy silently drifting from it.
 */
export const GPA_SCALE: Record<string, number> = {
  "A+": 4.0,
  A: 4.0,
  "A-": 3.7,
  "B+": 3.3,
  B: 3.0,
  "B-": 2.7,
  "C+": 2.3,
  C: 2.0,
  "C-": 1.7,
  "D+": 1.3,
  D: 1.0,
  "D-": 0.7,
  F: 0.0,
};

export function computeProjectedGPA(courses: { predicted: string }[]): number {
  courses = courses.filter((c) => c.predicted !== "—");
  if (courses.length === 0) return 0;
  const total = courses.reduce((sum, c) => {
    const points = Object.prototype.hasOwnProperty.call(GPA_SCALE, c.predicted) ? GPA_SCALE[c.predicted] : 0;
    return sum + (typeof points === "number" ? points : 0);
  }, 0);
  return Math.round((total / courses.length) * 100) / 100;
}

/**
 * Predicted grade = least-squares trend across recent graded assignments,
 * projected one step forward — NOT a copy of the current grade.
 *
 * This matches the documented spec ("extrapolating the trend so far"), and is
 * why a student pulling their scores up sees a predicted grade above their
 * current one. Falls back to the current average when there aren't enough
 * graded points to establish a direction (a single score is not a trend).
 */
export function predict(points: number[], current?: number): {
  predictedPct: number;
  trend: "up" | "down" | "flat";
} {
  let clean = points.filter((p) => typeof p === "number" && !Number.isNaN(p));
  if (typeof current === "number" && Number.isFinite(current) && current > 0 && clean.length >= 3) {
    clean = clean.slice(-8);
    const n = clean.length, mx = (n - 1) / 2, my = clean.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { num += (i - mx) * (clean[i] - my); den += (i - mx) ** 2; }
    const slope = den === 0 ? 0 : num / den;
    const next = Math.max(0, Math.min(100, my + slope * (n - mx)));
    const moved = Math.max(-15, Math.min(15, (next - current) / 2));
    const predictedPct = Math.max(0, Math.min(100, Math.round(current + moved)));
    const trend = moved > 0.5 ? "up" : moved < -0.5 ? "down" : "flat";
    return { predictedPct, trend };
  }
  if (clean.length === 0) return { predictedPct: 0, trend: "flat" };

  const average = clean.reduce((a, b) => a + b, 0) / clean.length;
  if (clean.length < 3) {
    return { predictedPct: Math.round(average), trend: "flat" };
  }

  const n = clean.length;
  const meanX = (n - 1) / 2;
  const meanY = average;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (clean[i] - meanY);
    den += (i - meanX) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanX;
  const projected = intercept + slope * n;

  // Clamp: a steep upward run shouldn't project a 140%, and a collapse
  // shouldn't project a negative.
  const predictedPct = Math.max(0, Math.min(100, Math.round(projected)));

  // A trend arrow should reflect a real move, not float noise — one third of
  // a point per assignment is the threshold for calling it a direction.
  const trend = slope > 0.33 ? "up" : slope < -0.33 ? "down" : "flat";
  return { predictedPct, trend };
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Fri Aug 21" — the format the assignment lists already render. */
export function formatDue(value: string | number | undefined): string {
  const date = toDate(value);
  if (!date) return "";
  return `${DOW[date.getUTCDay()]} ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** "Aug 4" — the format the prediction chart's X axis already renders. */
export function formatShortDate(value: string | number | undefined): string {
  const date = toDate(value);
  if (!date) return "";
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** "2h ago" — the format the "Updated" column already renders. */
export function relativeTime(value: string | number | undefined, now: number = Date.now()): string {
  const date = toDate(value);
  if (!date) return "";
  const seconds = Math.floor((now - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatShortDate(value);
}

/** A Schoology timestamp (unix seconds, or "YYYY-MM-DD HH:MM:SS") as ms, or null. */
export function schoologyTime(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  return toDate(value)?.getTime() ?? null;
}

export function schoologyLocalMs(value: unknown, tz: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number" || /^\d+$/.test(String(value))) {
    const seconds = Number(value);
    return seconds ? seconds * 1000 : null;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(value).trim());
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 23), +(m[5] ?? 59), +(m[6] ?? 0));
  if (Number.isNaN(wall)) return null;
  // The zone's offset at that moment, checked twice so a time right at a
  // daylight-saving change lands on the right side of it.
  let ms = wall - zoneOffset(wall, tz);
  ms = wall - zoneOffset(ms, tz);
  return ms;
}

const ZONE_PARTS = new Map<string, Intl.DateTimeFormat>();
/** How far `tz` is ahead of UTC at `ms`, in ms. Unknown zones count as UTC. */
function zoneOffset(ms: number, tz: string): number {
  let f = ZONE_PARTS.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    } catch {
      return 0;
    }
    if (ZONE_PARTS.size > 50) ZONE_PARTS.clear();
    ZONE_PARTS.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour === 24 ? 0 : p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

const TIME_FORMATS = new Map<string, Intl.DateTimeFormat>();
/** "11:59 PM" in the student's zone. */
export function timeLabel(ms: number, tz: string): string {
  let f = TIME_FORMATS.get(tz);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true });
    } catch {
      f = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit", hour12: true });
    }
    if (TIME_FORMATS.size > 50) TIME_FORMATS.clear();
    TIME_FORMATS.set(tz, f);
  }
  return f.format(new Date(ms));
}

/** dueAt (ISO) and time ("11:59 PM") for a Schoology due date, or nothing when it has none. */
/** `src`: the zone Schoology's clock time is in (the student's account, sourceZone.ts); `tz`: the zone it's shown in. */
function dueParts(value: unknown, tz: string, src = tz): { dueAt?: string; time?: string } {
  const ms = schoologyLocalMs(value, src);
  return ms === null ? {} : { dueAt: new Date(ms).toISOString(), time: timeLabel(ms, tz) };
}

function dayIn(ms: number, tz: string): string {
  const off = zoneOffset(ms, tz);
  return new Date(ms + off).toISOString().slice(0, 10);
}

function toDate(value: string | number | undefined): Date | null {
  if (value === undefined || value === null || value === "") return null;
  // Schoology returns both unix timestamps (numeric strings) and
  // "YYYY-MM-DD HH:MM:SS" strings depending on the field.
  if (typeof value === "number" || /^\d+$/.test(String(value))) {
    const seconds = Number(value);
    if (!seconds) return null;
    return new Date(seconds * 1000);
  }
  const normalized = String(value).replace(" ", "T") + "Z";
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

type Raw = Record<string, any>;

export interface AdaptedCourse {
  id: string;
  name: string;
  color: string;
  grade: string;
  pct: number;
  predicted: string;
  predictedPct: number;
  trend: "up" | "down" | "flat";
  updated: string;
  code: string;
  /** The class period from the section's title ("Period 3", "P3", "3rd Period"), else "". */
  period: number | "";
  /** The section's own name when it says more than the period, else "". */
  section: string;
  /** Always "" in the bundle; the app fills it from GET /data/people. */
  teacher: string;
  /** With more than one grading term (TERMS): this class in each term, by term id. The fields above are the current term's. */
  terms?: Record<string, TermGrade>;
  /** Grade odds (gradeOdds), only when asked for (adaptCourses' odds: Averages Plus). */
  odds?: GradeOdds;
}

/** One class in one grading term. */
export interface TermGrade {
  grade: string;
  pct: number;
  predicted: string;
  predictedPct: number;
  trend: "up" | "down" | "flat";
  /** No grade in this term (the class isn't in it, or nothing's graded yet). */
  none?: boolean;
  /** The chart's last few scores in this term (titles added with the bundle's). */
  history: HistorySeries;
  /** Grade odds for the term that's on now, when asked for. */
  odds?: GradeOdds;
}

const PERIOD_RE = /\b(?:period|per|pd|p)\.?\s*0?(\d{1,2})(?![0-9])|\b0?(\d{1,2})(?:st|nd|rd|th)\s+(?:period|per\b|pd\b)/i;

export function parsePeriod(text: unknown): number | "" {
  const m = String(text ?? "").match(PERIOD_RE);
  if (!m) return "";
  const n = Number(m[1] ?? m[2]);
  return Number.isInteger(n) && n >= 0 && n <= 15 ? n : "";
}

/**
 * What a section title adds beyond the period: "" for "Period 3" or "P3"
 * alone (the card already shows the period), and "" when it only repeats
 * the course's own name.
 */
export function sectionLabel(text: unknown, courseName: string): string {
  const label = toPlainText(text ?? "").slice(0, 120);
  if (!label) return "";
  if (label.toLowerCase() === courseName.trim().toLowerCase()) return "";
  const rest = label.replace(PERIOD_RE, "").replace(/[\s\-–—:|,.()#]+/g, "");
  return rest ? label : "";
}

export interface HistorySeries {
  points: number[];
  dates: string[];
  titles?: [string, string][];
  ids?: string[];
}

export interface AdaptedBundle {
  COURSES: AdaptedCourse[];
  HISTORY: Record<string, HistorySeries>;
  OVERDUE: Raw[];
  UPCOMING: Raw[];
  TODAY: Raw[];
  MESSAGES: Raw[];
}

/**
 * Pulls the last few graded assignments for one section out of a grades
 * payload and turns them into the percentage series the prediction chart draws.
 */
function historyForSection(gradeEntry: Raw, only: Set<string> | null = null): HistorySeries {
  const buckets: Raw[] = [];
  for (const period of asArray(gradeEntry?.period)) {
    if (only && !only.has(String(period?.period_id ?? ""))) continue;
    for (const assignment of asArray(period?.assignment)) {
      buckets.push(assignment);
    }
  }

  const scored = buckets
    .map((a) => {
      const earned = num(a?.grade);
      const possible = num(a?.max_points);
      if (earned === null || !possible) return null;
      // `exception` marks excused (1) / incomplete (2) work — neither is a
      // real score and including them would drag the trend line down.
      if (num(a?.exception)) return null;
      return {
        pct: Math.round((earned / possible) * 100),
        at: toDate(a?.timestamp ?? a?.created)?.getTime() ?? 0,
        raw: a?.timestamp ?? a?.created,
        id: String(a?.assignment_id ?? ""),
      };
    })
    .filter((x): x is { pct: number; at: number; raw: any; id: string } => x !== null)
    .sort((a, b) => a.at - b.at)
    .slice(-5);

  return {
    points: scored.map((s) => s.pct),
    dates: scored.map((s) => formatShortDate(s.raw)),
    ids: scored.map((s) => s.id),
  };
}

export function addHistoryTitles(history: Record<string, HistorySeries>, assignmentsBySection: Record<string, Raw[]>, courses: AdaptedCourse[] = []): void {
  // each term's own chart too (COURSES[].terms)
  const all: [string, HistorySeries][] = Object.entries(history);
  for (const c of courses) for (const t of Object.values(c.terms ?? {})) all.push([c.id, t.history]);
  const done = new Set<HistorySeries>();
  for (const [sectionId, series] of all) {
    if (done.has(series)) continue;
    done.add(series);
    const ids = series.ids ?? [];
    delete series.ids;
    const byId = new Map<string, Raw>();
    for (const a of assignmentsBySection[sectionId] ?? []) {
      const id = String(a?.id ?? "");
      if (/^\d{1,20}$/.test(id)) byId.set(id, a);
      const gid = String(a?.grade_item_id ?? "");
      if (gid !== id && /^\d{1,20}$/.test(gid)) byId.set(gid, a);
    }
    series.titles = series.points.map((_, i) => {
      const a = byId.get(ids[i] ?? "");
      if (!a) return ["", "assignment"];
      return [toPlainText(a?.title ?? "").slice(0, 200), TYPE_MAP[String(a?.type ?? "").toLowerCase()] ?? "assignment"];
    });
  }
}

export function assignmentScore(gradeSections: Raw[], sectionId: string, assignmentId: string): { earned: number; possible: number } | null {
  for (const entry of gradeSections ?? []) {
    if (String(entry?.section_id ?? entry?.id ?? "") !== sectionId) continue;
    for (const row of gradeRows(entry)) {
      if (String(row?.assignment_id ?? "") === assignmentId) return scoreOf(row);
    }
  }
  return null;
}

function latestGradeTime(gradeEntry: Raw | undefined): number | undefined {
  let latest = 0;
  for (const period of asArray(gradeEntry?.period)) {
    for (const a of asArray(period?.assignment)) {
      const t = toDate(a?.timestamp)?.getTime() ?? 0;
      if (t > latest) latest = t;
    }
  }
  return latest ? Math.floor(latest / 1000) : undefined;
}

export function freshenUpdated(courses: { id: string; updated: string }[], grades: Raw[], bySection: Record<string, Raw[]>, now: number = Date.now()): void {
  const gradesBySection = new Map<string, Raw>();
  for (const entry of grades ?? []) gradesBySection.set(String(entry?.section_id ?? entry?.id ?? ""), entry);
  for (const c of courses) {
    let latest = latestGradeTime(gradesBySection.get(c.id)) ?? 0;
    for (const a of bySection[c.id] ?? []) {
      const t = Number(a?.last_updated ?? 0);
      if (Number.isFinite(t) && t > latest && t * 1000 <= now + 60_000) latest = t;
    }
    if (latest) c.updated = relativeTime(latest, now);
  }
}

export function adaptCourses(
  sections: Raw[],
  grades: Raw[],
  opts: { terms?: Term[]; term?: string; odds?: boolean } = {}
): { COURSES: AdaptedCourse[]; HISTORY: AdaptedBundle["HISTORY"] } {
  // more than one grading term: the class's numbers are the current term's (TERM), and each term's are under `terms`
  const terms = opts.terms ?? [];
  const termNow = terms.length ? opts.term ?? "" : "";
  const gradesBySection = new Map<string, Raw>();
  for (const entry of grades) {
    const id = String(entry?.section_id ?? entry?.id ?? "");
    if (id) gradesBySection.set(id, entry);
  }

  const COURSES: AdaptedCourse[] = [];
  const HISTORY: AdaptedBundle["HISTORY"] = {};

  for (const section of sections) {
    const id = String(section?.id ?? section?.section_id ?? "");
    if (!id) continue;

    const gradeEntry = gradesBySection.get(id) ?? {};
    const main = termGrade(gradeEntry, termNow, terms, true, !!opts.odds);
    HISTORY[id] = main.history;
    const name =
      section?.course_title ||
      section?.section_title ||
      section?.title ||
      "Untitled course";
    const period = parsePeriod(section?.section_title);
    const titleLabel = sectionLabel(section?.section_title, String(name));

    const course: AdaptedCourse = {
      id,
      name,
      color: colorForCourse(id),
      grade: main.grade,
      pct: main.pct,
      predicted: main.predicted,
      predictedPct: main.predictedPct,
      trend: main.trend,
      ...(main.odds ? { odds: main.odds } : {}),
      updated: relativeTime(latestGradeTime(gradeEntry) ?? gradeEntry?.timestamp ?? section?.last_updated),
      code: toPlainText(section?.course_code ?? "").slice(0, 40),
      period: period === "" ? parsePeriod(section?.section_code) : period,
      section: titleLabel || (section?.section_title ? "" : sectionLabel(section?.section_code, String(name))),
      teacher: "",
    };
    // the term that's on now and the whole course get a projection; a past term's grade is where it ended
    if (terms.length) course.terms = Object.fromEntries(terms.map((t) => [t.id, t.id === termNow ? main : termGrade(gradeEntry, t.id, terms, t.id === "final")]));
    COURSES.push(course);
  }

  return { COURSES, HISTORY };
}

/**
 * One class's grade in one grading term: Schoology's own grade for that term (final_grade), else the average of
 * its last few scores. "" is the class's grade with no terms to pick from (Schoology's first reported grade).
 */
function termGrade(gradeEntry: Raw, tid: string, terms: Term[], project: boolean, odds = false): TermGrade {
  const only = tid ? termScope(terms, tid) : null;
  const history = historyForSection(gradeEntry, only);
  const finals = asArray(gradeEntry?.final_grade);
  const finalGrade = tid ? finals.find((f) => String(f?.period_id ?? "") === tid) : finals[0];
  // Prefer the section's own reported final grade; fall back to averaging
  // the graded assignments we could see.
  const reportedPct = num(finalGrade?.grade);
  const fallbackPct = history.points.length
    ? Math.round(history.points.reduce((a, b) => a + b, 0) / history.points.length)
    : null;
  const pct = reportedPct ?? fallbackPct ?? 0;
  const none = history.points.length === 0 && !(reportedPct !== null && reportedPct > 0);
  let predictedPct = pct, trend: "up" | "down" | "flat" = "flat", chances: GradeOdds | null = null;
  if (project) {
    const input = { gradeEntry, assignments: undefined, reportedPct, ...(tid ? { only } : {}) };
    const better = projectGrade(input);
    ({ predictedPct, trend } = better ?? predict(history.points, reportedPct ?? undefined));
    if (odds && !none) chances = gradeOdds(input);
  }
  return {
    grade: none ? "—" : letterFromPct(pct),
    pct,
    predicted: none ? "—" : letterFromPct(predictedPct || pct),
    predictedPct: predictedPct || pct,
    trend,
    ...(none ? { none: true } : {}),
    ...(chances ? { odds: chances } : {}),
    history,
  };
}

/**
 * The predicted grade, made better.
 *
 * predict() above only looked at the last few scores as equal percentages. This looks at how the class grade is
 * actually made and what's still coming:
 *  - every graded score, by points (a 100-point test counts more than a 5-point quiz);
 *  - momentum: where the student's scores are heading (smoothed(), below) against the whole term, at most 12 points
 *    either way: the coming work is expected at that level;
 *  - each grading category at its own rate plus that momentum, combined by the class's own category weights (work
 *    outside them doesn't count, as in Schoology), or by total points when it has none;
 *  - the work still to come: the next 4 assignments, shaped like the work so far (their points and categories).
 *    Only the grades payload is needed, so the bundle and the live grade checks (GET /data/grades) agree; a
 *    caller can pass the class's assignments to count its listed ungraded work instead.
 * The answer is then anchored to Schoology's own grade: predicted = reported grade + (projected - current) by this
 * model, so rounding, dropped scores or rules we can't see don't show up as a fake change. Needs 3 graded scores;
 * fewer keep predict()'s answer.
 */
type ProjectInput = { gradeEntry: Raw | undefined; assignments: Raw[] | undefined; reportedPct: number | null; only?: Set<string> | null };
type Scored = { e: number; p: number; at: number; cat: string };

/**
 * Damped-trend exponential smoothing (Holt's method with damping) over the scores in the order they were graded:
 * the level follows recent work, each score moving it by its points (a 100-point test a lot, a 5-point quiz a little),
 * and the trend fades by PHI each step ahead, so a run of good or bad scores never projects past what's believable.
 * The answer is the average of the next AHEAD forecasts, as a rate (0.9 = 90%).
 */
export const SMOOTH = { alpha: 0.4, beta: 0.15, phi: 0.8, ahead: 4 };
export function smoothed(scores: { e: number; p: number }[]): number {
  const list = scores.filter((g) => g.p > 0);
  if (!list.length) return 0;
  const avgP = list.reduce((n, g) => n + g.p, 0) / list.length;
  const x = (g: { e: number; p: number }) => Math.max(0, Math.min(1.2, g.e / g.p));
  let level = x(list[0]), trend = 0;
  for (let i = 1; i < list.length; i++) {
    const w = Math.max(0.05, Math.min(3, list[i].p / avgP));
    const a = 1 - (1 - SMOOTH.alpha) ** w, b = 1 - (1 - SMOOTH.beta) ** w;
    const was = level;
    level = a * x(list[i]) + (1 - a) * (was + SMOOTH.phi * trend);
    trend = b * (level - was) + (1 - b) * SMOOTH.phi * trend;
  }
  let sum = 0, damp = 0;
  for (let h = 1; h <= SMOOTH.ahead; h++) { damp += SMOOTH.phi ** h; sum += level + damp * trend; }
  return Math.max(0, Math.min(1.2, sum / SMOOTH.ahead));
}

/** The model behind projectGrade() and gradeOdds(): the scores, each category's rate, the work still to come. */
function gradeModel(input: ProjectInput) {
  const entry = input.gradeEntry ?? {};
  // the grading term(s) asked for (null: the whole course); else the period Schoology's reported grade is for,
  // when it says; else every period's work
  const periodId = String(asArray(entry?.final_grade)[0]?.period_id ?? "");
  const periods = asArray(entry?.period);
  const only = input.only;
  const usePeriods = only !== undefined ? (only ? periods.filter((p) => only.has(String(p?.period_id ?? p?.id ?? ""))) : periods)
    : periodId && periods.some((p) => String(p?.period_id ?? p?.id ?? "") === periodId) ? periods.filter((p) => String(p?.period_id ?? p?.id ?? "") === periodId) : periods;
  const graded: Scored[] = [];
  const gradedIds = new Set<string>();
  for (const period of usePeriods) for (const row of asArray(period?.assignment)) {
    const sc = scoreOf(row);
    const id = String(row?.assignment_id ?? "");
    if (id) gradedIds.add(id);
    if (!sc) continue;
    graded.push({ e: sc.earned, p: sc.possible, at: schoologyTime(row?.timestamp) ?? 0, cat: String(row?.category_id ?? "") });
  }
  const cats = new Map<string, number>();   // category -> weight (0 when the class doesn't weight)
  for (const c of asArray(entry?.grading_category)) {
    const id = String(c?.id ?? "");
    const w = num(c?.weight);
    if (id) cats.set(id, w !== null && w > 0 ? w : 0);
  }
  const weighted = [...cats.values()].some((w) => w > 0);
  // with weights, work outside the weighted categories doesn't count toward the grade, so it doesn't set the pace either
  if (weighted) for (let i = graded.length - 1; i >= 0; i--) if (!((cats.get(graded[i].cat) ?? 0) > 0)) graded.splice(i, 1);
  if (graded.length < 3) return null;
  graded.sort((a, b) => a.at - b.at);


  // Momentum: where the scores are heading (smoothed) against the whole term. Steady work: 0. Each category then keeps
  // its own rate plus that momentum, so a strong category isn't pulled toward the average (that made steady students
  // look like they were slipping).
  const pointsRate = (list: Scored[]) => list.reduce((n, g) => n + g.e, 0) / list.reduce((n, g) => n + g.p, 0);
  const overall = pointsRate(graded);
  const momentum = Math.max(-0.12, Math.min(0.12, smoothed(graded) - overall));
  const byCat = new Map<string, Scored[]>();
  for (const g of graded) { const k = weighted ? g.cat : ""; byCat.set(k, [...(byCat.get(k) ?? []), g]); }
  const rate = (k: string) => {
    const list = byCat.get(k) ?? [];
    // a category with no scores yet: the student's overall rate
    const own = list.length ? pointsRate(list) : overall;
    return Math.min(1.1, Math.max(0, own + momentum));
  };

  // what's still to come, by category
  const remaining = new Map<string, number>();
  for (const a of input.assignments ?? []) {
    const id = String(a?.id ?? "");
    const gid = String(a?.grade_item_id ?? "");
    if (!/^\d{1,20}$/.test(id) || gradedIds.has(id) || (gid && gradedIds.has(gid))) continue;
    if (String(a?.published ?? "1") === "0" || String(a?.count_in_grade ?? "1") === "0") continue;
    const pts = num(a?.max_points);
    if (pts === null || pts <= 0) continue;
    const cat = String(a?.grading_category ?? "");
    const k = weighted ? (cats.has(cat) ? cat : "?") : "";
    remaining.set(k, (remaining.get(k) ?? 0) + pts);
  }
  if (!remaining.size) {
    // nothing listed (or not asked): the next 4 assignments, shaped like the work so far
    const avgPts = graded.reduce((n, g) => n + g.p, 0) / graded.length;
    for (const [k, list] of byCat) remaining.set(k, avgPts * 4 * (list.length / graded.length));
  }

  const grade = (withRemaining: boolean) => {
    const keys = new Set([...byCat.keys(), ...remaining.keys()]);
    if (!weighted) {
      let e = 0, p = 0;
      for (const k of keys) {
        for (const g of byCat.get(k) ?? []) { e += g.e; p += g.p; }
        if (withRemaining) { const r = remaining.get(k) ?? 0; e += rate(k) * r; p += r; }
      }
      return p > 0 ? e / p : null;
    }
    let sum = 0, wsum = 0;
    for (const k of keys) {
      const w = cats.get(k) ?? 0;
      if (!(w > 0)) continue;   // work outside the weighted categories doesn't count, as in Schoology
      let e = 0, p = 0;
      for (const g of byCat.get(k) ?? []) { e += g.e; p += g.p; }
      if (withRemaining) { const r = remaining.get(k) ?? 0; e += rate(k) * r; p += r; }
      if (p <= 0) continue;
      sum += w * (e / p); wsum += w;
    }
    return wsum > 0 ? sum / wsum : null;
  };
  const now = grade(false);
  if (now === null) return null;
  const base = input.reportedPct !== null && input.reportedPct > 0 ? input.reportedPct : now * 100;
  return { graded, cats, weighted, byCat, rate, remaining, overall, now, base, grade };
}

export function projectGrade(input: ProjectInput): { predictedPct: number; trend: "up" | "down" | "flat" } | null {
  const m = gradeModel(input);
  if (!m) return null;
  const then = m.grade(true);
  if (then === null) return null;
  const move = (then - m.now) * 100;
  const predictedPct = Math.max(0, Math.min(110, Math.round(m.base + move)));
  const trend = move > 0.5 ? "up" : move < -0.5 ? "down" : "flat";
  return { predictedPct, trend };
}

/**
 * Grade odds (Averages Plus): the rest of the term played out ODDS_RUNS times (1,000: well under 1 ms a class). Each coming assignment scores at its
 * category's rate (with the momentum, as projectGrade) give or take how much that category's scores vary, plus one
 * shared swing per run for a good or bad stretch. Each run is anchored to Schoology's grade the same way. The answer:
 * the middle 80% of where the grade lands (low to high) and the chance of each letter, most likely first (letters
 * under 3% left out). The same scores always give the same answer (the random numbers are seeded from them), so the
 * odds don't flicker between loads. Needs 3 graded scores, like projectGrade.
 */
export const ODDS_RUNS = 1000;
export interface GradeOdds { low: number; high: number; letters: [string, number][] }
export function gradeOdds(input: ProjectInput): GradeOdds | null {
  const m = gradeModel(input);
  if (!m) return null;
  const rateOf = (list: Scored[]) => list.reduce((n, g) => n + g.e, 0) / list.reduce((n, g) => n + g.p, 0);
  // how much scores vary (by points), shrunk toward the whole class's spread when a category has only a few
  const spreadOf = (list: Scored[]) => {
    const r = rateOf(list), p = list.reduce((n, g) => n + g.p, 0);
    return Math.sqrt(list.reduce((n, g) => n + g.p * (Math.min(1.2, g.e / g.p) - r) ** 2, 0) / p);
  };
  const all = spreadOf(m.graded);
  const spread = new Map<string, number>();
  for (const k of new Set([...m.byCat.keys(), ...m.remaining.keys()])) {
    const list = m.byCat.get(k) ?? [];
    const share = Math.min(1, list.length / 5);
    spread.set(k, Math.max(0.02, Math.min(0.25, (list.length ? spreadOf(list) : all) * share + all * (1 - share))));
  }
  // the coming work as single assignments, each about the size of that category's usual one
  const avgP = m.graded.reduce((n, g) => n + g.p, 0) / m.graded.length;
  const coming: { k: string; p: number }[] = [];
  for (const [k, pts] of m.remaining) {
    const list = m.byCat.get(k) ?? [];
    const size = list.length ? list.reduce((n, g) => n + g.p, 0) / list.length : avgP;
    const count = Math.max(1, Math.min(12, Math.round(pts / size)));
    for (let i = 0; i < count; i++) coming.push({ k, p: pts / count });
  }
  // seeded from the scores themselves
  let seed = 2166136261;
  for (const g of m.graded) for (const v of [g.e, g.p]) { seed ^= Math.round(v * 100); seed = Math.imul(seed, 16777619) >>> 0; }
  seed ^= Math.round(m.base * 100); seed = Math.imul(seed, 16777619) >>> 0;
  const rand = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  // the runs work on plain arrays, one slot per category (in the same order as before, so the numbers don't change);
  // each category's rate is worked out once, not once per score (that made the odds about 4 ms a class)
  const keys = [...new Set([...m.byCat.keys(), ...m.remaining.keys()])];
  const K = keys.length, slot = new Map(keys.map((k, i) => [k, i] as [string, number]));
  const doneE = new Float64Array(K), doneP = new Float64Array(K), weight = new Float64Array(K);
  keys.forEach((k, i) => { const list = m.byCat.get(k) ?? []; doneE[i] = list.reduce((n, g) => n + g.e, 0); doneP[i] = list.reduce((n, g) => n + g.p, 0); weight[i] = m.cats.get(k) ?? 0; });
  const cK = Int32Array.from(coming, (c) => slot.get(c.k)!), cP = Float64Array.from(coming, (c) => c.p);
  const cRate = Float64Array.from(coming, (c) => m.rate(c.k)), cSpread = Float64Array.from(coming, (c) => spread.get(c.k) ?? all);
  const addE = new Float64Array(K), addP = new Float64Array(K);
  const runs: number[] = [];
  for (let r = 0; r < ODDS_RUNS; r++) {
    const swing = normal() * all * 0.5;   // a good or bad stretch moves every coming score together
    addE.fill(0); addP.fill(0);
    for (let i = 0; i < cK.length; i++) {
      const score = Math.max(0, Math.min(1.1, cRate[i] + swing + normal() * cSpread[i]));
      addE[cK[i]] += score * cP[i]; addP[cK[i]] += cP[i];
    }
    let g: number | null;
    if (!m.weighted) {
      let e = 0, p = 0;
      for (let k = 0; k < K; k++) { e += doneE[k] + addE[k]; p += doneP[k] + addP[k]; }
      g = p > 0 ? e / p : null;
    } else {
      let sum = 0, wsum = 0;
      for (let k = 0; k < K; k++) {
        const w = weight[k];
        if (!(w > 0)) continue;
        const e = doneE[k] + addE[k], p = doneP[k] + addP[k];
        if (p <= 0) continue;
        sum += w * (e / p); wsum += w;
      }
      g = wsum > 0 ? sum / wsum : null;
    }
    if (g === null) return null;
    runs.push(Math.max(0, Math.min(110, m.base + (g - m.now) * 100)));
  }
  runs.sort((a, b) => a - b);
  const at = (q: number) => runs[Math.min(runs.length - 1, Math.floor(q * runs.length))];
  const count = new Map<string, number>();
  for (const v of runs) { const L = letterFromPct(Math.round(v)); count.set(L, (count.get(L) ?? 0) + 1); }
  // whole percents that add up to 100 (largest remainders), then the ones under 3% left out
  const shares = [...count].map(([L, n]) => ({ L, raw: (n / runs.length) * 100 }));
  const whole = shares.map((x) => ({ L: x.L, v: Math.floor(x.raw), rest: x.raw - Math.floor(x.raw) }));
  let left = 100 - whole.reduce((n, x) => n + x.v, 0);
  for (const x of [...whole].sort((a, b) => b.rest - a.rest)) { if (left <= 0) break; x.v++; left--; }
  const letters = whole.filter((x) => x.v >= 3).sort((a, b) => b.v - a.v).map((x) => [x.L, x.v] as [string, number]);
  return { low: Math.round(at(0.1)), high: Math.round(at(0.9)), letters };
}

export function isOutsideTool(raw: Raw): boolean {
  const kind = String(raw?.assignment_type ?? "").toLowerCase();
  return /lti|external|tool/.test(kind);
}

/** The distinct assignment_type values in a bundle, for the log above: short plain words only, nothing a teacher wrote. */
export function assignmentTypesSeen(bySection: Record<string, Raw[]>): string[] {
  const seen = new Set<string>();
  for (const list of Object.values(bySection)) {
    if (!Array.isArray(list)) continue;
    for (const a of list) {
      const kind = String(a?.assignment_type ?? "");
      seen.add(/^[A-Za-z0-9_-]{1,40}$/.test(kind) ? kind : kind ? "(other)" : "(none)");
      if (seen.size >= 20) break;
    }
  }
  return [...seen].sort();
}

const TYPE_MAP: Record<string, string> = {
  assignment: "assignment",
  discussion: "discussion",
  assessment: "assessment",
  quiz: "assessment",
  test: "assessment",
  assessment_v2: "assessment",
};

export function discussionsAsWork(list: Raw[] | null | undefined): Raw[] {
  return (list ?? [])
    .filter((d) => d && /^\d{1,20}$/.test(String(d.id ?? "")) && String(d.published ?? "1") !== "0" && (d.due || String(d.graded ?? "0") === "1"))
    .map((d) => ({ ...d, type: "discussion", allow_dropbox: "0", description: d.body ?? "" }));
}

export function adaptAssignments(
  assignmentsBySection: Record<string, Raw[]>,
  tz = "UTC",
  now = Date.now(),
  /** The zone Schoology's due times are in (the student's account); defaults to `tz`. */
  src = tz,
  /** Extra credit that's already graded ("<class>:<assignment>", gradedExtra): nothing left to do, so it isn't listed. */
  skip: Set<string> = new Set()
): { OVERDUE: Raw[]; UPCOMING: Raw[]; TODAY: Raw[] } {
  const today = dayIn(now, tz);

  const OVERDUE: Raw[] = [];
  const UPCOMING: Raw[] = [];
  const TODAY: Raw[] = [];

  for (const [courseId, assignments] of Object.entries(assignmentsBySection)) {
    for (const assignment of assignments) {
      const dueMs = schoologyLocalMs(assignment?.due, src);
      if (dueMs === null) continue; // undated work belongs in neither bucket
      if (skip.has(`${courseId}:${assignment?.id}`)) continue;

      const item = {
        type: TYPE_MAP[String(assignment?.type ?? "").toLowerCase()] ?? "assignment",
        title: assignment?.title ?? "Untitled",
        courseId,
        due: formatDue(assignment?.due),
        dueAt: new Date(dueMs).toISOString(),
        time: timeLabel(dueMs, tz),
        id: String(assignment?.id ?? ""),
        ...(isOutsideTool(assignment) ? { outside: true } : {}),
        ...(["0", 0, false, "false"].includes(assignment?.allow_dropbox) ? { noDropbox: true } : {}),
        // the teacher locked submissions: the work stays visible, but Schoology takes no new versions
        ...(!["0", 0, false, "false"].includes(assignment?.allow_dropbox) && ["1", 1, true, "true"].includes(assignment?.dropbox_locked) ? { locked: true } : {}),
      };

      if (dayIn(dueMs, tz) === today) {
        TODAY.push({ title: item.title, courseId, id: item.id, ...(item.outside ? { outside: true } : {}), ...(item.noDropbox ? { noDropbox: true } : {}), ...(item.locked ? { locked: true } : {}) });
      }

      // "Completed" is deliberately not inferred here — Schoology reports
      // submission state per grade item, and guessing from the assignment
      // alone would mark submitted work as overdue.
      if (dueMs < now) {
        OVERDUE.push(item);
      } else {
        UPCOMING.push(item);
      }
    }
  }

  const byDue = (a: Raw, b: Raw) => Date.parse(a.dueAt) - Date.parse(b.dueAt);
  OVERDUE.sort(byDue);
  UPCOMING.sort(byDue);

  // The lists are previews on Home; the full set lives on /assignments.
  return { OVERDUE, UPCOMING: UPCOMING.slice(0, 25), TODAY };
}

export function toPlainText(html: unknown): string {
  const withBreaks = String(html ?? "").slice(0, 100_000).replace(/<\s*(br|\/p|\/div|\/li)\b[^<>]*>/gi, " ");
  const noTags = withBreaks.replace(/<[^<>]*>/g, "");
  return decodeEntities(noTags).replace(/\s+/g, " ").trim();
}

/**
 * What someone wrote in a message or its subject, lines kept. Schoology keeps these as plain text and shows
 * them exactly as typed, so "is a<b and 5>3?" stays whole: "<b and 5>" isn't a tag there. Two kinds do get read as HTML:
 * one that starts with a tag or has a link in it, and what Averages itself sent before Dec 29, 2026, when it wrote
 * apostrophes, quotes, & and < as codes (told by having no bare one of those anywhere).
 */
export function typedText(body: unknown): string {
  const text = String(body ?? "").slice(0, 100_000).replace(/\r\n?/g, "\n");
  const coded = !/[<>"']|&(?!(?:#\d+|#x[0-9a-f]+|[a-z]+);)/i.test(text.replace(/<br ?\/?>/gi, ""));
  if (!coded && !/^\s*<[a-z][a-z0-9]*\b[^<>]*>/i.test(text) && !/<a\s[^<>]*\bhref\s*=/i.test(text)) return text;
  const lines = text.replace(/<\s*br\b[^<>]*>/gi, "\n").replace(/<\s*\/\s*(p|div|li|h[1-6]|blockquote)\s*>/gi, "\n");
  return decodeEntities(lines.replace(/<[^<>]*>/g, ""));
}

/** HTML entities to characters, exactly one level (see toPlainText). Run only on text whose tags are already gone. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    return Object.prototype.hasOwnProperty.call(named, code.toLowerCase()) ? named[code.toLowerCase()] : whole;
  });
}

/**
 * Emoji as HTML codes ("😀" → "&#128512;"), for a written answer, which is a web page: Schoology can't store the
 * characters themselves (see emoji.ts).
 */
export function emojiCodes(html: string): string {
  return html.replace(/[\u{10000}-\u{10FFFF}]/gu, (ch) => `&#${ch.codePointAt(0)};`);
}

/** The first `max` characters (never half an emoji). */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return Array.from(text).slice(0, max).join("");
}

export function adaptMessages(messages: Raw[], names?: Map<string, string>): Raw[] {
  return messages.slice(0, 25).map((message) => ({
    from:
      (typeof message?.author_name === "string" && toPlainText(message.author_name).slice(0, 120)) ||
      names?.get(String(message?.author_id ?? "")) ||
      "Teacher",
    courseId: "",
    // Flattened before truncating, so the 140 characters are visible text and
    // a long opening tag can't use them all up.
    preview: clip(namesToEmoji(typedText(message?.message ?? message?.subject ?? "").replace(/\s+/g, " ").trim()), 140),
    time: relativeTime(message?.last_updated ?? message?.created),
    subject: namesToEmoji(typedText(message?.subject ?? "").replace(/\s+/g, " ").trim()),
    unread: String(message?.message_status ?? "").toLowerCase() === "unread",
    id: String(message?.id ?? ""),
    authorId: /^\d{1,20}$/.test(String(message?.author_id ?? "")) ? String(message.author_id) : "",
  }));
}

export interface AttachmentFile {
  id: string;
  name: string;
  ext: string;
  /** Bytes; 0 when Schoology doesn't say. */
  size: number;
}

export interface AssignmentDetail {
  id: string;
  sectionId: string;
  title: string;
  description: string;
  due: string;
  dueAt?: string;
  time?: string;
  type: string;
  maxPoints: number | null;
  /** The student's score once graded, from their grades (the route adds it); null when not graded. */
  score?: { earned: number; possible: number } | null;
  /** The assignment's grading period (the route adds it); null when it has none or Schoology didn't name it. */
  gradingPeriod?: { title: string; start: string; end: string } | null;
  files: AttachmentFile[];
  links: { title: string; url: string }[];
  outside: boolean;
  /** "open": Schoology takes a submission now; "closed": the teacher closed it; "none": no dropbox. */
  submissions?: "open" | "closed" | "none";
  /** The class comments under it are on (Schoology's allow_discussion). */
  comments?: boolean;
}

/**
 * Schoology nests list-ish things two ways depending on the endpoint:
 * `files: [...]` or `files: { file: [...] }` (and a bare object for one).
 */
function nestedList(container: unknown, inner: string): Raw[] {
  if (Array.isArray(container)) return container as Raw[];
  if (container && typeof container === "object") {
    const value = (container as Raw)[inner];
    if (value !== undefined) return asArray(value);
  }
  return [];
}

/**
 * The assignment page's description and Attached Materials. Download paths
 * are deliberately NOT included: the browser only ever gets a file's id, and
 * the Worker looks the real path up again when a file is opened in Canva.
 */
export function adaptAssignmentDetail(raw: Raw, sectionId: string, tz = "UTC", src = tz): AssignmentDetail {
  const attachments = raw?.attachments ?? {};
  const files = nestedList(attachments?.files, "file")
    .map((f) => {
      const filename = String(f?.filename ?? f?.title ?? "");
      const name = Array.from(String(f?.title || filename || "File")).slice(0, 255).join(""); // never cut an emoji in half
      const ext = String(f?.extension ?? "").toLowerCase().replace(/^\./, "") || extOf(filename) || extOf(name);
      return { id: String(f?.id ?? ""), name, ext, size: num(f?.filesize) ?? 0 };
    })
    .filter((f) => f.id);
  const links = nestedList(attachments?.links, "link")
    .map((l) => ({ title: toPlainText(l?.title ?? l?.url ?? "Link").slice(0, 255), url: String(l?.url ?? "") }))
    .filter((l) => /^https?:\/\//i.test(l.url));
  return {
    id: String(raw?.id ?? ""),
    sectionId,
    title: toPlainText(raw?.title ?? "Untitled"),
    description: toPlainText(raw?.description ?? ""),
    due: formatDue(raw?.due),
    ...dueParts(raw?.due, tz, src),
    type: TYPE_MAP[String(raw?.type ?? "").toLowerCase()] ?? "assignment",
    maxPoints: pointsOf(raw?.max_points),
    files,
    links,
    outside: isOutsideTool(raw),
    // Whether Schoology takes a submission right now: no dropbox at all, or the teacher closed it.
    submissions: ["0", 0, false, "false"].includes(raw?.allow_dropbox) ? "none" : ["1", 1, true, "true"].includes(raw?.dropbox_locked) ? "closed" : "open",
    // the class comments box: off only when Schoology says so
    comments: !["0", 0, false, "false"].includes(raw?.allow_discussion),
  };
}

/** A points total the assignment page can show: positive and finite, up to two decimals; anything else is null. */
function pointsOf(value: unknown): number | null {
  const n = num(value);
  if (n === null || !Number.isFinite(n) || n <= 0 || n > 100000) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Schoology's own PDF copy of an uploaded file, made for its viewer (Word, PowerPoint, Excel and
 * the like): `converted_download_path` once `converted_status` is 1 and the copy is a PDF. Only
 * for files that aren't PDFs already, and only on api.schoology.com (the one host our signature
 * goes to). "" when there's none.
 */
export function pdfPreviewPath(f: Raw): string {
  const done = ["1", 1].includes(f?.converted_status);
  const isPdf = String(f?.converted_extension ?? "").toLowerCase().replace(/^\./, "") === "pdf";
  const path = String(f?.converted_download_path ?? "");
  if (!done || !isPdf || fileNameOf(f).ext === "pdf") return "";
  return /^https:\/\/api\.schoology\.com\//.test(path) ? path : "";
}

/** The raw file entry for an attachment id, with its Schoology download path (Worker only). */
export function findAttachment(raw: Raw, fileId: string): { name: string; downloadPath: string; size: number; previewPath: string } | null {
  for (const f of nestedList(raw?.attachments?.files, "file")) {
    if (String(f?.id ?? "") !== fileId) continue;
    // Same name as the Files list shows, with the real extension even when the title has none.
    return { name: fileNameOf(f).name, downloadPath: String(f?.download_path ?? ""), size: num(f?.filesize) ?? 0, previewPath: pdfPreviewPath(f) };
  }
  return null;
}

export interface CourseFile {
  /** Schoology's attachment id. */
  id: string;
  /** Shown name, always with its extension. */
  name: string;
  ext: string;
  /** Bytes; 0 when Schoology doesn't say. */
  size: number;
  /** Section id. */
  course: string;
  /** Where it's attached: a Materials document or an assignment. */
  kind: "document" | "assignment";
  /** That document's or assignment's id (needed to download it again). */
  parent: string;
  folder?: string;
  parentTitle: string;
  /** Upload time in ms, 0 when unknown. */
  at: number;
  /** Schoology has a PDF copy to preview it with (GET /data/attachment?as=pdf). Only sent when true. */
  preview?: true;
  /** Its first page's pass for GET /data/preview (sealed: the download address inside isn't readable). Only for files that have one. */
  t?: string;
}

export const MAX_COURSE_FILES = 1000;

/**
 * A file's shown name and extension, the same in the Files list and on the
 * downloaded file: plain-text title (else the filename), cut by character
 * (never mid-emoji), with its extension on the end. The extension must look
 * like one (letters and digits, up to 8).
 */
function fileNameOf(f: Raw): { name: string; ext: string } {
  const filename = String(f?.filename ?? "");
  const title = toPlainText(f?.title ?? "").trim();
  const given = String(f?.extension ?? "").toLowerCase().replace(/^\./, "");
  const ext = (/^[a-z0-9]{1,8}$/.test(given) ? given : "") || extOf(filename) || extOf(title);
  let name = Array.from(title || filename || "File").slice(0, 240).join("");
  if (ext && !extOf(name)) name = `${name}.${ext}`;
  return { name, ext };
}

/** The file attachments on one document or assignment, named with their extension. */
export function attachedFiles(raw: Raw): { id: string; name: string; ext: string; size: number; at: number; preview?: true }[] {
  return nestedList(raw?.attachments?.files, "file")
    .map((f) => {
      const { name, ext } = fileNameOf(f);
      const at = toDate(f?.timestamp ?? undefined)?.getTime() ?? 0;
      return { id: String(f?.id ?? ""), name, ext, size: num(f?.filesize) ?? 0, at, ...(pdfPreviewPath(f) ? { preview: true as const } : {}) };
    })
    .filter((f) => /^\d{1,20}$/.test(f.id));
}

/** Biggest file whose first page is drawn (GET /data/preview): bigger ones show their file type's icon. */
export const PREVIEW_MAX_BYTES = 10 * 1024 * 1024;
/**
 * Where each class file's first page can be drawn from (Worker only, never sent as it is): a PDF's own file, or
 * Schoology's PDF copy of another kind. Keyed "<kind>:<parent>:<file id>", like the Files list's items. Files over
 * PREVIEW_MAX_BYTES are left out.
 */
export function previewSources(bySection: Record<string, { documents: Raw[] | null; assignments: Raw[] | null }>): Map<string, { path: string; size: number }> {
  const out = new Map<string, { path: string; size: number }>();
  for (const lists of Object.values(bySection)) {
    for (const [kind, list] of [["document", lists.documents ?? []], ["assignment", lists.assignments ?? []]] as const) {
      for (const item of list) {
        const parent = String(item?.id ?? "");
        if (!/^\d{1,20}$/.test(parent)) continue;
        for (const f of nestedList(item?.attachments?.files, "file")) {
          const id = String(f?.id ?? ""), size = num(f?.filesize) ?? 0;
          if (!/^\d{1,20}$/.test(id) || size > PREVIEW_MAX_BYTES) continue;
          const path = fileNameOf(f).ext === "pdf" ? String(f?.download_path ?? "") : pdfPreviewPath(f);
          if (/^https:\/\/api\.schoology\.com\//.test(path)) out.set(`${kind}:${parent}:${id}`, { path, size });
        }
      }
    }
  }
  return out;
}

/**
 * Every file in the student's courses: teachers' Materials documents and the
 * files attached to assignments, newest first. No download paths: the
 * browser gets ids, and the Worker looks the file up again to download it.
 */
export function adaptCourseFiles(
  bySection: Record<string, { documents: Raw[] | null; assignments: Raw[] | null }>,
): { files: CourseFile[]; partial: boolean } {
  const files: CourseFile[] = [];
  let partial = false;
  for (const [course, lists] of Object.entries(bySection)) {
    if (!lists.documents || !lists.assignments) partial = true;
    // A full page (200) may mean Schoology has more than it sent.
    if ((lists.documents?.length ?? 0) >= 200 || (lists.assignments?.length ?? 0) >= 200) partial = true;
    for (const [kind, list] of [["document", lists.documents ?? []], ["assignment", lists.assignments ?? []]] as const) {
      for (const item of list) {
        const parent = String(item?.id ?? "");
        if (!/^\d{1,20}$/.test(parent)) continue;
        const parentTitle = toPlainText(item?.title ?? "").slice(0, 255) || (kind === "document" ? "Document" : "Assignment");
        const fid = String(item?.course_fid ?? item?.folder_id ?? "");
        const folder = /^\d{1,20}$/.test(fid) && fid !== "0" ? fid : "";
        for (const f of attachedFiles(item)) {
          files.push({ ...f, course, kind, parent, parentTitle, ...(folder ? { folder } : {}) });
        }
      }
    }
  }
  files.sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
  if (files.length > MAX_COURSE_FILES) partial = true;
  return { files: files.slice(0, MAX_COURSE_FILES), partial };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Most graded items listed per category. */
const GRADEBOOK_PER_CATEGORY = 60;
/** Exceptions that mean "no score": 1 excused, 2 incomplete. (3 is missing.) */
const NO_SCORE_EXCEPTIONS = new Set([1, 2]);

/** 18 -> "18", 7.5 -> "7.5". */
function trimNumber(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** Every graded-assignment row in one section's grades entry (all grading periods). */
export function gradeRows(entry: Raw | undefined): Raw[] {
  const rows: Raw[] = [];
  for (const period of asArray(entry?.period)) rows.push(...asArray(period?.assignment));
  return rows;
}
/** Each graded assignment's grading term ("p<period id>"), by assignment id. */
function termsOfRows(entry: Raw | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const period of asArray(entry?.period)) {
    const n = periodNumber(period?.period_id);
    if (n) for (const row of asArray(period?.assignment)) { const id = String(row?.assignment_id ?? ""); if (id) out.set(id, "p" + n); }
  }
  return out;
}
/** An assignment's grading term: where its grade sits, else the term the assignment was posted in. */
function termOf(id: string, rowTerms: Map<string, string>, assignment?: Raw): string {
  const n = periodNumber(assignment?.grading_period);
  return rowTerms.get(id) ?? (n && n !== "0" ? "p" + n : "");
}

/** A row's score, when it has a real one: a number, points possible, and not excused/incomplete. */
export function scoreOf(row: Raw | undefined): { earned: number; possible: number } | null {
  if (!row) return null;
  const earned = num(row.grade);
  const possible = num(row.max_points);
  if (earned === null || possible === null || possible <= 0 || earned < 0) return null;
  if (NO_SCORE_EXCEPTIONS.has(num(row.exception) ?? 0)) return null;
  return { earned, possible };
}

/** The points a row gives on top (work out of 0), or null when it isn't extra credit or has none. */
function extraCreditOf(row: Raw | undefined, points = num(row?.max_points)): number | null {
  const earned = num(row?.grade);
  if (!row || points !== 0 || earned === null || earned <= 0) return null;
  return NO_SCORE_EXCEPTIONS.has(num(row.exception) ?? 0) ? null : earned;
}

/** The extra credit (work out of 0) that has its points, in every class, as "<class>:<assignment>". */
export function gradedExtra(grades: Raw[]): Set<string> {
  const out = new Set<string>();
  for (const g of asArray(grades)) for (const row of gradeRows(g)) {
    const earned = num(row?.grade);
    if (earned !== null && earned > 0 && !((num(row?.max_points) ?? 0) > 0) && !(num(row?.exception) ?? 0)) out.add(`${g?.section_id ?? g?.id}:${row?.assignment_id}`);
  }
  return out;
}

type Counted = { got: number; of: number };
/** A category's average the way Schoology works it out. Work out of 0 is extra credit: on top, never one of the scores. */
function averageBy(work: Counted[], each: boolean, drop: number): number | null {
  let scores = work.filter((w) => w.of > 0);
  if (drop && scores.length > drop) scores = [...scores].sort((a, b) => a.got / a.of - b.got / b.of).slice(drop);
  if (!scores.length) return null;
  const extra = work.reduce((n, w) => n + (w.of > 0 ? 0 : w.got), 0);
  return each
    ? (scores.reduce((n, w) => n + (w.got / w.of) * 100, 0) + extra) / scores.length
    : ((scores.reduce((n, w) => n + w.got, 0) + extra) / scores.reduce((n, w) => n + w.of, 0)) * 100;
}
/**
 * How the teacher averages each category. Schoology only tells teachers
 * (calculation_type, drop_lowest), but it gives students every category's
 * average per term, so the rule is the one that comes out at those numbers.
 * When both do (everything out of the same points), it's the rule the class's
 * other categories use, else by points.
 */
export function gradingRules(gradeEntry: Raw | undefined, categories: Raw[] = []): Map<string, { each: boolean; drop: number; avg: Record<string, number> }> {
  const work = new Map<string, Counted[]>(), out = new Map<string, { each: boolean; drop: number; avg: Record<string, number> }>();
  for (const period of asArray(gradeEntry?.period)) {
    for (const row of asArray(period?.assignment)) {
      const got = num(row?.grade);
      if (got === null || got < 0 || NO_SCORE_EXCEPTIONS.has(num(row?.exception) ?? 0)) continue;
      const key = `${String(period?.period_id ?? "")} ${String(row?.category_id ?? "")}`;
      work.set(key, [...(work.get(key) ?? []), { got, of: num(row?.max_points) ?? 0 }]);
    }
  }
  const seen = new Map<string, { term: string; avg: number }[]>();
  for (const f of asArray(gradeEntry?.final_grade)) {
    const term = String(f?.period_id ?? "");
    if (term === "final") continue;
    for (const c of asArray(f?.grading_category)) {
      const avg = num(c?.grade), id = String(c?.category_id ?? "");
      if (avg !== null && id) seen.set(id, [...(seen.get(id) ?? []), { term, avg }]);
    }
  }
  const unsure: string[] = [];
  let percent = 0, points = 0;
  for (const [id, terms] of seen) {
    const fits = (each: boolean, drop: number) => terms.every(({ term, avg }) => { const v = averageBy(work.get(`${term} ${id}`) ?? [], each, drop); return v !== null && Math.abs(v - avg) < 0.02; });
    const rule = { each: false, drop: 0, avg: Object.fromEntries(terms.map((t) => [t.term, t.avg])) };
    out.set(id, rule);
    let known = false;
    for (let drop = 0; drop <= 3 && !known; drop++) {
      const byPercent = fits(true, drop), byPoints = fits(false, drop);
      if (!byPercent && !byPoints) continue;
      known = true;
      rule.drop = drop;
      if (byPercent && byPoints) unsure.push(id);
      else if (byPercent) { rule.each = true; percent++; } else points++;
    }
    // neither fits (Schoology knows something we don't): the one that comes closer
    if (!known) {
      const miss = (each: boolean) => terms.reduce((n, { term, avg }) => n + Math.abs((averageBy(work.get(`${term} ${id}`) ?? [], each, 0) ?? avg) - avg), 0);
      rule.each = miss(true) < miss(false);
    }
  }
  if (percent > points) for (const id of unsure) out.get(id)!.each = true;
  // a teacher's own answer says it outright
  for (const c of categories) {
    const type = num(c?.calculation_type), id = String(c?.id ?? "");
    if (type === null || !id) continue;
    out.set(id, { avg: out.get(id)?.avg ?? {}, each: type === 1, drop: Math.min(10, Math.max(0, Math.floor(num(c?.drop_lowest) ?? 0))) });
  }
  return out;
}

/** Assignment titles by id for one section's assignments list. */
function titlesOf(assignments: Raw[] | undefined): Map<string, string> {
  const titles = new Map<string, string>();
  for (const a of assignments ?? []) {
    const id = String(a?.id ?? "");
    if (/^\d{1,20}$/.test(id)) titles.set(id, toPlainText(a?.title ?? "").slice(0, 200) || "Untitled");
    const gid = String(a?.grade_item_id ?? "");
    if (gid !== id && /^\d{1,20}$/.test(gid)) titles.set(gid, toPlainText(a?.title ?? "").slice(0, 200) || "Untitled");
  }
  return titles;
}

export interface RecentGrade {
  title: string;
  courseId: string;
  letter: string;
  pct: number;
  pts: string;
  when: string;
  isNew: boolean;
  id: string;
  /** The grading term it's in ("p<period id>"), when Schoology says. */
  gp?: string;
}

/**
 * Home's Recent Grades for Schoology: the newest scores across every class, at most 10. Built from the
 * grades and assignments the bundle already fetched, so it costs no extra
 * Schoology calls. Grades read from Schoology carry no title, so a score is
 * only listed when its assignment's title is known (the first 12 classes,
 * whose assignments the bundle reads).
 */
export function adaptRecentGrades(grades: Raw[], assignmentsBySection: Record<string, Raw[]>, now: number = Date.now()): RecentGrade[] {
  const out: { at: number; grade: RecentGrade }[] = [];
  for (const entry of grades) {
    const courseId = String(entry?.section_id ?? entry?.id ?? "");
    if (!courseId || !Object.prototype.hasOwnProperty.call(assignmentsBySection, courseId)) continue;
    const titles = titlesOf(assignmentsBySection[courseId]);
    const rowTerms = termsOfRows(entry);
    for (const row of gradeRows(entry)) {
      const id = String(row?.assignment_id ?? "");
      const title = titles.get(id);
      const score = scoreOf(row);
      if (!title || !score) continue;
      const at = schoologyTime(row?.timestamp) ?? 0;
      const pct = Math.round((score.earned / score.possible) * 100);
      out.push({
        at,
        grade: {
          title,
          courseId,
          letter: letterFromPct(pct),
          pct,
          pts: `${trimNumber(score.earned)}/${trimNumber(score.possible)}`,
          when: at ? relativeTime(String(Math.floor(at / 1000)), now) : "",
          isNew: at > now - 2 * DAY_MS,
          id,
          ...(rowTerms.get(id) ? { gp: rowTerms.get(id) } : {}),
        },
      });
    }
  }
  out.sort((a, b) => b.at - a.at);
  return out.slice(0, 10).map((x) => x.grade);
}

type GradeExtras = { gradedAt?: number; due?: number; comment?: string; missing?: boolean; excused?: boolean; type?: "discussion" | "assessment"; noDropbox?: true; locked?: true; outside?: true };
function gradeExtras(graded: Raw | undefined, assignment: Raw | undefined, src?: string): GradeExtras {
  const out: GradeExtras = {};
  // a graded discussion is listed with the assignments; its page on Schoology is a discussion's, not /assignment/{id}
  const kind = assignment ? TYPE_MAP[String(assignment.type ?? "").toLowerCase()] : undefined;
  if (kind === "discussion" || kind === "assessment") out.type = kind;
  const at = graded ? schoologyTime(graded.timestamp) : null;
  if (at) out.gradedAt = at;
  // the due time is a clock time in the student's Schoology zone (`src`); without one it was read as UTC, as before
  const due = assignment ? (src ? schoologyLocalMs(assignment.due, src) : schoologyTime(assignment.due)) : null;
  if (due) out.due = due;
  const comment = graded && String(graded.comment_status ?? "1") !== "0" ? clip(namesToEmoji(toPlainText(graded.comment ?? "")), 400).trim() : "";
  if (comment) out.comment = comment;
  if (graded && num(graded.exception) === 3) out.missing = true;
  // exception 1 = excused (Schoology's grade docs): the teacher let the student off, so it's never overdue
  if (graded && num(graded.exception) === 1) out.excused = true;
  // How it's turned in, the same flags as the due lists (adaptSchoologyDue): work that's only in the gradebook (past
  // the lists' first 25, or undated) showed a Turn in button even when the teacher turned submissions off.
  if (assignment && kind !== "discussion") {
    if (["0", 0, false, "false"].includes(assignment.allow_dropbox)) out.noDropbox = true;
    else if (["1", 1, true, "true"].includes(assignment.dropbox_locked)) out.locked = true;
    if (isOutsideTool(assignment)) out.outside = true;
  }
  return out;
}

/** Extra credit (work out of 0) that has its points, for the class page: listed, but never averaged by us. */
export type ExtraCredit = GradebookCategory["assignments"][number] & { cat: string };

/** One grading category of a class, with its graded work (the Gradebook pages and the grade calculator). */
export interface GradebookCategory {
  name: string;
  /** Percent of the overall grade. */
  weight: number;
  /** Every score counts the same, whatever it's out of (Schoology's "Percent"). Left out: by points ("Total Points"). */
  each?: true;
  /** How many of the lowest scores the teacher drops. */
  drop?: number;
  /** Schoology's own average for this category, by grading term ("p<period id>"). */
  avg?: Record<string, number>;
  assignments: ({
    title: string; score?: number; points: number; graded: boolean; id: string;
    gradedAt?: number; due?: number;
    /** the teacher's comment on the grade (plain text, at most 400 characters), */
    comment?: string;
    /** and Schoology's "missing" mark (exception 3). */
    missing?: boolean;
    /** a graded discussion or a test, so its link goes to the right Schoology page (plain assignments leave it out) */
    type?: "discussion" | "assessment";
    /** Schoology: the grading term it's in ("p<period id>", as the grades payload names it). */
    gp?: string;
    /** Submissions turned off, locked, or done in an outside tool (as on the due lists). */
    noDropbox?: true; locked?: true; outside?: true;
  })[];
}

/**
 * One course's Grades tab for Schoology (the gradebook page's GRADEBOOK
 * shape): the class's grading categories with their
 * weights, each holding the work worth points in it, oldest first.
 *
 * `categories` is GET /sections/{id}/grading_categories when the gradebook
 * extra read it (exact names and weights), else the grades payload's own
 * `grading_category` list (the bundle, which reads nothing extra; weights are
 * sometimes missing there). A class with no weighted categories counts total
 * points: one "All work" group worth 100. Work in no known category goes
 * in "No category" (weight 0).
 *
 * Unpublished work and work that doesn't count toward the grade are left
 * out; a score is shown only when it's a real one (not excused/incomplete).
 *
 * `extra`: also work out of 0 that has points, which is how teachers give
 * extra credit in Schoology. Only Blueprints asks for it: the app's own pages
 * divide by the points.
 */
export function adaptSchoologyGradebook(input: { categories: Raw[] | null; gradeEntry: Raw | undefined; assignments: Raw[]; tz?: string; extra?: boolean }): { categories: GradebookCategory[]; extra?: ExtraCredit[] } {
  const scores = new Map<string, Raw>();
  const rowTerms = termsOfRows(input.gradeEntry);
  for (const row of gradeRows(input.gradeEntry)) {
    const id = String(row?.assignment_id ?? "");
    if (/^\d{1,20}$/.test(id)) scores.set(id, row);
  }

  type Row = { row: GradebookCategory["assignments"][number]; category: string; at: number };
  const rows: Row[] = [];
  const seen = new Set<string>();
  for (const a of input.assignments) {
    const id = String(a?.id ?? "");
    if (!/^\d{1,20}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    if (String(a?.published ?? "1") === "0" || String(a?.count_in_grade ?? "1") === "0") continue;
    const gid = String(a?.grade_item_id ?? "");
    if (gid && gid !== id) seen.add(gid);
    const graded = scores.get(id) ?? (gid ? scores.get(gid) : undefined);
    const points = num(a?.max_points) ?? num(graded?.max_points);
    const bonus = input.extra && points === 0 ? extraCreditOf(graded, 0) : null;
    if (points === null || (points <= 0 && bonus === null)) continue;
    const title = toPlainText(a?.title ?? "").slice(0, 200) || "Untitled";
    const score = bonus === null ? scoreOf(graded) : { earned: bonus, possible: 0 };
    const gp = termOf(graded ? String(graded.assignment_id ?? id) : id, rowTerms, a);
    rows.push({
      row: { ...(score ? { title, score: score.earned, points, graded: true, id } : { title, points, graded: false, id }), ...gradeExtras(graded, a, input.tz), ...(gp ? { gp } : {}) },
      category: String(a?.grading_category ?? graded?.category_id ?? ""),
      at: schoologyTime(a?.due) ?? schoologyTime(graded?.timestamp) ?? Number.MAX_SAFE_INTEGER,
    });
  }
  // Scores for work the assignments list didn't include (a long list's later
  // pages): they count toward the grade, so they're listed too.
  for (const [id, row] of scores) {
    if (seen.has(id)) continue;
    const bonus = input.extra ? extraCreditOf(row) : null;
    const score = bonus === null ? scoreOf(row) : { earned: bonus, possible: 0 };
    if (!score) continue;
    rows.push({
      row: { title: "Assignment", score: score.earned, points: score.possible, graded: true, id, ...gradeExtras(row, undefined, input.tz), ...(rowTerms.get(id) ? { gp: rowTerms.get(id) } : {}) },
      category: String(row?.category_id ?? ""),
      at: schoologyTime(row?.timestamp) ?? Number.MAX_SAFE_INTEGER,
    });
  }
  rows.sort((a, b) => a.at - b.at);
  const list = (rs: Row[]) => rs.slice(-GRADEBOOK_PER_CATEGORY).map((r) => r.row);
  // extra credit apart from the scores, for the class page: there's no "out of" to work a percent from
  const names = new Map(asArray(input.categories ?? input.gradeEntry?.grading_category).map((c) => [String(c?.id ?? ""), toPlainText(c?.title ?? c?.name ?? "").slice(0, 80)]));
  const extra: ExtraCredit[] = [];
  if (!input.extra) for (const a of input.assignments) {
    const id = String(a?.id ?? ""), row = scores.get(id) ?? scores.get(String(a?.grade_item_id ?? "")), got = num(a?.max_points) === 0 ? extraCreditOf(row, 0) : null;
    if (got === null || !/^\d{1,20}$/.test(id) || String(a?.published ?? "1") === "0" || extra.length >= GRADEBOOK_PER_CATEGORY || extra.some((x) => x.id === id)) continue;
    const { due, ...more } = gradeExtras(row, a, input.tz), gp = termOf(String(row?.assignment_id ?? id), rowTerms, a);
    extra.push({ title: toPlainText(a?.title ?? "").slice(0, 200) || "Untitled", score: got, points: 0, graded: true, id, ...more, ...(due ? { due } : {}), cat: names.get(String(a?.grading_category ?? row?.category_id ?? "")) ?? "", ...(gp ? { gp } : {}) });
  }
  const also = extra.length ? { extra } : {};

  const cats: { id: string; name: string; weight: number; order: number }[] = [];
  const known = new Set<string>();
  asArray(input.categories ?? input.gradeEntry?.grading_category).forEach((cat, index) => {
    const id = String(cat?.id ?? "");
    if (!id || known.has(id)) return;
    known.add(id);
    const weight = num(cat?.weight);
    const delta = num(cat?.delta);
    cats.push({
      id,
      name: toPlainText(cat?.title ?? cat?.name ?? "").slice(0, 80) || "Category",
      weight: weight !== null && weight > 0 ? Math.round(weight * 100) / 100 : 0,
      order: delta ?? index,
    });
  });
  if (!cats.some((c) => c.weight > 0)) return { categories: [{ name: "All work", weight: 100, assignments: list(rows) }], ...also };

  cats.sort((a, b) => a.order - b.order);
  const rules = gradingRules(input.gradeEntry, asArray(input.categories));
  const categories: GradebookCategory[] = cats.map((c) => {
    const rule = rules.get(c.id);
    return {
      name: c.name, weight: c.weight,
      ...(rule?.each ? { each: true as const } : {}), ...(rule?.drop ? { drop: rule.drop } : {}), ...(rule && Object.keys(rule.avg).length ? { avg: rule.avg } : {}),
      assignments: list(rows.filter((r) => r.category === c.id)),
    };
  });
  const other = rows.filter((r) => !known.has(r.category));
  if (other.length) categories.push({ name: "No category", weight: 0, assignments: list(other) });
  return { categories, ...also };
}
