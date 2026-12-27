// A class leaderboard: students who join get a made-up name, and are ranked by points for turning work in on time and
// for grades. The points are worked out here, from Schoology, never taken from the app. What's kept is the total only
// (leaderboardStore.ts): never which assignment or grade a point came from.
import { currentTerm, dayIn, periodIdsOf, periodNumber, termScope, type Term } from "./terms.ts";
import { gradeRows, letterFromPct, schoologyLocalMs, schoologyTime, scoreOf } from "./adapt.ts";
import { thingOf } from "./leaderboardNames.ts";
import { asArray } from "./util.ts";

type Raw = Record<string, any>;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The board opens once this many students in the class have joined. */
export const OPENS_AT = 5;
/** Places shown. Someone further down sees these and their own place, never who is last. */
export const SHOWN = 10;
/** A membership nobody has updated for this long is deleted (last year's classes). */
export const STALE_MS = 186 * DAY_MS;

export const ON_TIME = 10;
export const DAY_EARLY = 5;
export const GRADE_POINTS: Record<string, number> = { A: 10, B: 7, C: 4, D: 1 };

/** The Averages Plus backgrounds ("" is the plain one). The app draws them (averages-leaderboard.css). */
export const BACKGROUNDS: readonly string[] = ["plus", "notebook", "comp", "graph", "chalk", "gym", "bus", "picnic", "night"];

/** Points for a score: A 10, B 7, C 4, D 1, F 0. The same letters the app shows for that percent. */
export function gradePoints(earned: number, possible: number): number {
  return GRADE_POINTS[letterFromPct(Math.round((earned / possible) * 100)).charAt(0)] ?? 0;
}

/**
 * Points for turning something in, once per assignment however many times it's turned in: from the first turn-in
 * that wasn't a draft. Turning it in again adds nothing and takes nothing away. Null when that was late or there's none.
 */
export function onTimePoints(turnIns: { created: number; draft: boolean }[], due: number): { points: number; at: number } | null {
  const times = turnIns.filter((t) => !t.draft && t.created > 0).map((t) => t.created), at = times.length ? Math.min(...times) : 0;
  if (!at || at > due + 60_000) return null;   // due 11:59 PM includes that whole minute
  return { points: ON_TIME + (at <= due - DAY_MS ? DAY_EARLY : 0), at };
}

/** The month a moment is in ("2026-12"), in UTC: a new one starts for every class at the same moment, 0:00 UTC on the 1st. */
export const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);
/** When this month's board starts over. */
export function monthEnds(now: number): number { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); }
/** When a term is over: the midnight after its last day ("YYYY-MM-DD") at the school, or null without a date. */
export function termEnds(end: string | undefined, tz: string): number | null { const ms = end ? schoologyLocalMs(`${end} 23:59:59`, tz) : null; return ms === null ? null : ms + 1000; }

/** The month and the grading term a class's points count in. Everyone in the class gets the same answer. */
export interface Span {
  /** "2026-12" */
  month: string;
  /** "p1179188", the school year ("y2026") for a class without grading terms, or "" when Schoology couldn't say just now. */
  term: string;
  title: string;
  start: string;
  end: string;
  /** The term and the ones inside it; null: everything counts. */
  scope: Set<string> | null;
}

/**
 * Only from what the class itself says (its own grading periods), never from the student's other classes or grades: a
 * student in quarter classes and one in semester classes would otherwise be ranked over different terms. The current one
 * is picked the way Automatic picks it (terms.ts currentTerm). Which term a student is looking at is never asked.
 */
export function spanOf(section: Raw | undefined, entry: Raw | undefined, info: Map<string, Raw>, now: number, tz: string): Span {
  const today = dayIn(now, tz), month = monthOf(now);
  const own = periodIdsOf(section ? [section] : [], []);
  const ids = own.length ? own : periodIdsOf([], entry ? [entry] : []);
  const day = (v: unknown) => /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? ""))?.[1] ?? "";
  const named = (n: string) => asArray(entry?.period).find((p) => periodNumber(p?.period_id) === n)?.period_title;
  // with only one term there's nothing to choose, so it counts even when Schoology won't give its dates
  const terms: Term[] = ids.filter((n) => info.has(n) || ids.length === 1).map((n) => {
    const i = info.get(n);
    return { id: "p" + n, title: String(i?.title ?? named(n) ?? "").trim().slice(0, 60), start: day(i?.start), end: day(i?.end), kids: [] };
  });
  for (const t of terms) {
    const up = periodNumber(info.get(t.id.slice(1))?.parent);
    const parent = up ? terms.find((x) => x.id === "p" + up && x !== t) : undefined;
    if (parent) parent.kids.push(t.id);
  }
  // the school year turns over in July
  const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 7 ? 1 : 0);
  if (!ids.length) return { month, term: `y${y}`, title: "", start: "", end: `${y + 1}-06-30`, scope: null };
  // a term Schoology wouldn't give right now may be the current one: better no answer than the wrong term
  // no term has dates: the one with the newest grade, as Automatic does. Someone with no grades yet can't say
  const newest = new Map<string, number>();
  for (const p of asArray(entry?.period)) for (const r of asArray(p?.assignment)) {
    const at = schoologyTime(r?.timestamp) ?? 0, id = "p" + periodNumber(p?.period_id);
    if (at > (newest.get(id) ?? 0)) newest.set(id, at);
  }
  const blind = terms.length > 1 && !terms.some((t) => t.start && t.end) && !terms.some((t) => newest.has(t.id));
  const unsure = blind || !terms.length || (terms.length < ids.length && !terms.some((t) => t.start && t.start <= today && today <= t.end));
  if (unsure) return { month, term: "", title: "", start: "", end: "", scope: null };
  const id = terms.length === 1 ? terms[0].id : currentTerm(terms, newest, now, tz);
  const t = terms.find((x) => x.id === id)!;
  return { month, term: id, title: t.title, start: t.start, end: t.end, scope: termScope(terms, id) };
}

/** Whether something counts this term: filed under it, else (no term, or one we don't know) on one of its days. */
export function inTerm(span: Span, gp: unknown, at: number | null, tz: string): boolean {
  if (!span.scope) return true;
  const n = periodNumber(gp);
  if (n && n !== "0" && span.scope.has("p" + n)) return true;
  if (!at || !span.start || !span.end) return !n || n === "0";
  const d = dayIn(at, tz);
  return span.start <= d && d <= span.end;
}

/** `partial`: some of it couldn't be read from Schoology this time, so there may be more. */
export interface Totals { month: number; term: number; partial?: boolean }

/** What a class's grades are worth: each graded thing once, by the grade it has now, in the month that grade was posted. */
export function gradeTotals(entry: Raw | undefined, assignments: Raw[], span: Span, tz: string): Totals {
  const out: Totals = { month: 0, term: 0 };
  const due = new Map<string, Raw>();
  for (const a of assignments ?? []) due.set(String(a?.id ?? ""), a);
  const gp = new Map<string, unknown>();
  for (const p of asArray(entry?.period)) for (const r of asArray(p?.assignment)) gp.set(String(r?.assignment_id ?? ""), p?.period_id);
  const seen = new Set<string>();
  for (const row of gradeRows(entry)) {
    const id = String(row?.assignment_id ?? ""), score = scoreOf(row);
    if (!id || !score || seen.has(id)) continue;
    seen.add(id);
    const points = gradePoints(score.earned, score.possible);
    if (!points) continue;
    const at = schoologyTime(row?.timestamp);
    if (at && monthOf(at) === span.month) out.month += points;
    const a = due.get(id);
    if (inTerm(span, periodNumber(gp.get(id)) ? gp.get(id) : a?.grading_period, schoologyLocalMs(a?.due, tz) ?? at, tz)) out.term += points;
  }
  return out;
}

/* ── One member, as kept ───────────────────────────────────────────────── */

/** A student in one class. Two totals and nothing about where they came from. */
export interface Member {
  name: string;
  /** Their Averages Plus background, kept while they don't have Plus but not shown. */
  bg: string;
  plus: boolean;
  month: string;
  monthPoints: number;
  /** When each total last changed: whoever got there first is ahead on a tie. */
  monthAt: number;
  term: string;
  termPoints: number;
  termAt: number;
  /** Last updated, for deleting the ones from classes that ended. */
  at: number;
}

/**
 * The member with these totals: worked out from scratch each time, so a changed grade changes its points, up or down.
 * A partial answer can only raise them (one slow answer from Schoology takes nothing away). No term: it's left alone.
 */
export function withTotals(m: Member, span: { month: string; term: string }, t: Totals, now: number): Member {
  const next = { ...m, at: now };
  const month = t.partial && m.month === span.month ? Math.max(m.monthPoints, t.month) : t.month;
  if (m.month !== span.month || month !== m.monthPoints) Object.assign(next, { month: span.month, monthPoints: month, monthAt: now });
  if (!span.term) return next;
  const term = t.partial && m.term === span.term ? Math.max(m.termPoints, t.term) : t.term;
  if (m.term !== span.term || term !== m.termPoints) Object.assign(next, { term: span.term, termPoints: term, termAt: now });
  return next;
}

export interface Row { i: number; name: string; points: number; bg?: string; me?: true }

/** The places for one span: the first ten, and the student's own when it's further down. No points yet: not on it. */
export function places(members: Map<string, Member>, uid: string, kind: "month" | "term", key: string): Row[] {
  const list = [...members].map(([id, m]) => ({ id, m, points: m[kind] === key ? m[`${kind}Points`] : 0, at: m[`${kind}At`] }))
    .filter((x) => x.points > 0)
    .sort((a, b) => b.points - a.points || a.at - b.at || a.m.name.localeCompare(b.m.name));
  return list.map((x, n): Row => ({ i: n + 1, name: x.m.name, points: x.points, ...(x.m.plus && x.m.bg ? { bg: x.m.bg } : {}), ...(x.id === uid ? { me: true as const } : {}) }))
    .filter((r) => r.i <= SHOWN || r.me);
}

export interface BoardAnswer {
  joined: boolean;
  open: boolean;
  /** How many have joined, only until it opens. */
  count?: number;
  need?: number;
  me?: { name: string; bg: string; month: number; term: number };
  month?: Row[];
  term?: Row[];
  termTitle?: string;
  /** Which month and term the places are for, so the app knows when a new one has started. */
  spans?: [string, string];
  /** The last day of the term ("YYYY-MM-DD"), when Schoology says: leaderboardRoutes.ts turns it into `ends`. */
  termEnd?: string;
  /** Things nobody in the class has: what Shuffle picks from. */
  free: string[];
}

/** What one student is told: made-up names and totals only, never who anyone is or how many are below them. */
export function boardAnswer(members: Map<string, Member>, uid: string, span: { month: string; term: string; title?: string; end?: string }, need: number, things: readonly string[]): BoardAnswer {
  const mine = members.get(uid), open = members.size >= need;
  const used = new Set([...members].filter(([id]) => id !== uid).map(([, m]) => thingOf(m.name)));
  const left = things.filter((t) => !used.has(t));
  const out: BoardAnswer = { joined: !!mine, open, free: left.length ? left : [...things] };
  if (!open) Object.assign(out, { count: members.size, need });
  if (!mine) return out;
  out.me = { name: mine.name, bg: mine.bg, month: mine.month === span.month ? mine.monthPoints : 0, term: mine.term === span.term ? mine.termPoints : 0 };
  if (span.title) out.termTitle = span.title;
  if (open) out.spans = [span.month, span.term];
  if (open && span.end) out.termEnd = span.end;
  if (open) { out.month = places(members, uid, "month", span.month); out.term = places(members, uid, "term", span.term); }
  return out;
}
