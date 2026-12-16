import { schoologyGet } from "./schoology.ts";
import type { Credentials } from "./oauth.ts";
import { asArray } from "./util.ts";

/**
 * Grading terms (Schoology's grading periods: quarters, semesters, a trimester). A school with more than one gets
 * a term picker in the app: every grade, list and chart then shows the picked term, and the current one is picked
 * first.
 *
 * The grades payload names a term "p<period id>" (and "final" for the whole course, when there's more than one
 * term). Each term's dates and parent (a quarter inside a semester) come from GET /gradingperiods/{id}, which a
 * student may read; each is kept a while, since a school's terms hardly change.
 */
export interface Term {
  /** As the grades payload names it: "p1179188", or "final" for the whole course. */
  id: string;
  title: string;
  /** "YYYY-MM-DD", or "" when Schoology didn't say. */
  start: string;
  end: string;
  /** Terms inside this one (a semester's quarters), by id. */
  kids: string[];
}

type Raw = Record<string, any>;
const KEEP_MS = 12 * 60 * 60 * 1000;
const KEEP_MISS_MS = 60 * 60 * 1000;
const MOST = 4000;
/** At most this many terms asked about in one request (the rest wait for the next one). */
const ASK_AT_MOST = 8;
const INFO = new Map<string, { v: Raw | null; at: number }>();

/** The plain period id from either form ("p1179188" or 1179188), or "" when it isn't one. */
export function periodNumber(id: unknown): string {
  const m = String(id ?? "").match(/^p?(\d{1,20})$/);
  return m ? m[1] : "";
}

/** Every grading period id the classes and grades name, plain. */
export function periodIdsOf(sections: Raw[], grades: Raw[]): string[] {
  const out = new Set<string>();
  for (const s of sections ?? []) for (const p of asArray(s?.grading_periods)) { const n = periodNumber(p); if (n) out.add(n); }
  for (const g of grades ?? []) {
    for (const p of asArray(g?.period)) { const n = periodNumber(p?.period_id); if (n) out.add(n); }
    for (const f of asArray(g?.final_grade)) { const n = periodNumber(f?.period_id); if (n) out.add(n); }
  }
  return [...out];
}

/** Each period's own details (title, start, end, parent) by plain id; ones Schoology wouldn't give are left out. */
export async function periodInfo(ids: string[], creds: Credentials, now = Date.now()): Promise<Map<string, Raw>> {
  const out = new Map<string, Raw>();
  const ask: string[] = [];
  for (const id of ids) {
    const kept = INFO.get(id);
    if (kept && now - kept.at < (kept.v ? KEEP_MS : KEEP_MISS_MS)) { if (kept.v) out.set(id, kept.v); }
    else ask.push(id);
  }
  await Promise.all(ask.slice(0, ASK_AT_MOST).map(async (id) => {
    let v: Raw | null = null;
    try { v = await schoologyGet<Raw>(`/gradingperiods/${id}`, creds); } catch { v = null; }
    if (v && typeof v !== "object") v = null;
    if (INFO.size >= MOST) INFO.clear();
    INFO.set(id, { v, at: now });
    if (v) out.set(id, v);
  }));
  return out;
}

/** A grading period's name and dates ("YYYY-MM-DD", "" when missing), from Schoology's /gradingperiods/{id}; null without a name. */
export function periodSummary(v: Raw | undefined): { title: string; start: string; end: string } | null {
  const title = String(v?.title ?? "").trim().slice(0, 60);
  return title ? { title, start: day(v?.start), end: day(v?.end) } : null;
}

/** A grading period's name as a class's grades already list it (period_title), or "" when they don't name it. */
export function periodTitleIn(gradeSections: Raw[] | null | undefined, sectionId: string, periodId: string): string {
  for (const entry of gradeSections ?? []) {
    if (String(entry?.section_id ?? entry?.id ?? "") !== sectionId) continue;
    for (const p of asArray(entry?.period)) {
      if (periodNumber(p?.period_id) === periodId) return String(p?.period_title ?? "").trim().slice(0, 60);
    }
  }
  return "";
}

/** Every term's name as the grades list it, by term id ("p123" → "Fall"): what an assignment's gp is called, with one term or many. */
export function periodNames(grades: Raw[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const g of grades ?? []) for (const p of asArray(g?.period)) {
    const n = periodNumber(p?.period_id), t = String(p?.period_title ?? "").trim().slice(0, 60);
    if (n && t && !out["p" + n]) out["p" + n] = t;
  }
  return out;
}

/* ── One term per set of days ──────────────────────────────────────────── */
// Teachers can each keep their own copy of a term (the same days under its own id). Copies with the same start and
// end day are one term; with no dates from Schoology, the same name is. Every copy becomes the lowest id, so a term
// picked in the app keeps its id from one load to the next.

const lowerId = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/** plain id → the id it's one term with (only copies are listed; an id missing here is its own term). */
export function termAliases(grades: Raw[], info: Map<string, Raw>, sections: Raw[] = []): Map<string, string> {
  const titles = new Map<string, string>();
  for (const g of grades ?? []) for (const p of asArray(g?.period)) {
    const n = periodNumber(p?.period_id), t = String(p?.period_title ?? "").trim();
    if (n && t && !titles.has(n)) titles.set(n, t);
  }
  const groups = new Map<string, string[]>();
  for (const n of new Set([...periodIdsOf(sections, grades), ...info.keys()])) {
    const i = info.get(n), start = day(i?.start), end = day(i?.end);
    const name = String(i?.title ?? titles.get(n) ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    const key = start && end ? `d:${start}|${end}` : name ? `t:${name}` : "";
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push(n);
    groups.set(key, list);
  }
  const out = new Map<string, string>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const keep = [...list].sort(lowerId)[0];
    for (const n of list) if (n !== keep) out.set(n, keep);
  }
  return out;
}

/** An id ("p123", "123" or 123) as the term it's one with, in the same form it came in. */
function aliased(id: unknown, alias: Map<string, string>): unknown {
  const n = periodNumber(id), to = n ? alias.get(n) : undefined;
  if (!to) return id;
  return typeof id === "string" && id.startsWith("p") ? "p" + to : typeof id === "number" ? Number(to) : to;
}

/**
 * The grades and period details with every copy of a term made one: period ids rewritten, a class's entries for the
 * same term joined, and parents (a semester's quarters) pointed at the kept id. Unchanged when there are no copies.
 */
export function mergeTerms(grades: Raw[], info: Map<string, Raw>, sections: Raw[] = []): { grades: Raw[]; info: Map<string, Raw>; alias: Map<string, string> } {
  const alias = termAliases(grades, info, sections);
  if (!alias.size) return { grades, info, alias };
  const outGrades = (grades ?? []).map((g) => {
    if (!g || typeof g !== "object") return g;
    const periods: Raw[] = [];
    for (const p of asArray(g.period)) {
      const id = aliased(p?.period_id, alias);
      const same = periods.find((q) => periodNumber(q.period_id) === periodNumber(id));
      if (same) same.assignment = [...asArray(same.assignment), ...asArray(p?.assignment)];
      else periods.push({ ...p, period_id: id, assignment: asArray(p?.assignment) });
    }
    const finals: Raw[] = [];
    for (const f of asArray(g.final_grade)) {
      const id = aliased(f?.period_id, alias);
      if (String(id) !== "final" && finals.some((x) => periodNumber(x.period_id) === periodNumber(id))) continue;
      finals.push({ ...f, period_id: id });
    }
    return { ...g, period: periods, final_grade: finals };
  });
  const outInfo = new Map<string, Raw>();
  for (const [n, v] of info) if (!alias.has(n)) outInfo.set(n, v && typeof v === "object" ? { ...v, parent: aliased(v.parent, alias) } : v);
  return { grades: outGrades, info: outInfo, alias };
}

/** A class's work with each assignment's grading_period pointed at the term it's one with. */
export function aliasWork<T extends Raw>(list: T[], alias: Map<string, string>): T[] {
  if (!alias.size) return list;
  return (list ?? []).map((a) => (a && periodNumber(a.grading_period) && alias.has(periodNumber(a.grading_period)) ? { ...a, grading_period: aliased(a.grading_period, alias) } : a));
}

const DAY_MS = 24 * 60 * 60 * 1000;
function day(value: unknown): string {
  const m = String(value ?? "").match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}
/** Today's date where the student is ("YYYY-MM-DD"): a term's dates are the school's days, so they're compared as days. */
export function dayIn(now: number, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}
const daysOf = (t: Term) => (Date.parse(t.end + "T00:00:00Z") - Date.parse(t.start + "T00:00:00Z")) / DAY_MS;

/**
 * The terms to pick from, and the current one. Only when the classes have more than one term between them; else
 * TERMS is [] and nothing changes (TERM is then the one term, or "").
 *
 * The current term: the one today falls in, where the student is (the shortest, when a quarter and its semester
 * both do); else, between terms, the one that ended last; else, before any has started, the first one. With no
 * dates at all, the one with the newest grade.
 */
export function adaptTerms(grades: Raw[], info: Map<string, Raw>, now = Date.now(), tz = "UTC"): { TERMS: Term[]; TERM: string } {
  const byId = new Map<string, Term>();
  const order: string[] = [];
  const newest = new Map<string, number>();
  let hasFinal = false;
  const add = (n: string, title?: unknown) => {
    const id = "p" + n;
    let t = byId.get(id);
    if (!t) {
      const i = info.get(n);
      t = { id, title: String(i?.title ?? title ?? "").trim().slice(0, 60), start: day(i?.start), end: day(i?.end), kids: [] };
      byId.set(id, t);
      order.push(id);
    }
    if (!t.title && title) t.title = String(title).trim().slice(0, 60);
    return t;
  };
  for (const g of grades ?? []) {
    for (const p of asArray(g?.period)) {
      const n = periodNumber(p?.period_id);
      if (!n) continue;
      add(n, p?.period_title);
      for (const a of asArray(p?.assignment)) {
        const at = Number(a?.timestamp) * 1000;
        if (Number.isFinite(at) && at > (newest.get("p" + n) ?? 0)) newest.set("p" + n, at);
      }
    }
    for (const f of asArray(g?.final_grade)) {
      if (String(f?.period_id ?? "") === "final") { hasFinal = true; continue; }
      const n = periodNumber(f?.period_id);
      if (n) add(n);
    }
  }
  // a quarter inside a semester: the semester lists it, and is listed itself even with no grades of its own
  for (const id of [...order]) {
    const parent = periodNumber(info.get(id.slice(1))?.parent);
    if (!parent || parent === "0" || "p" + parent === id) continue;
    const p = add(parent);
    if (!p.kids.includes(id)) p.kids.push(id);
  }
  const terms = order.map((id) => byId.get(id)!).filter(Boolean);
  for (const t of terms) if (!t.title) t.title = "Term";
  if (terms.length < 2) return { TERMS: [], TERM: terms[0]?.id ?? "" };

  terms.sort((a, b) => (a.start || "9999").localeCompare(b.start || "9999") || (b.end || "").localeCompare(a.end || "") || order.indexOf(a.id) - order.indexOf(b.id));
  const TERM = currentTerm(terms, newest, now, tz);
  if (hasFinal) terms.push({ id: "final", title: "Whole course", start: "", end: "", kids: [] });
  return { TERMS: terms, TERM };
}

export function currentTerm(terms: Term[], newest: Map<string, number> = new Map(), now = Date.now(), tz = "UTC"): string {
  const today = dayIn(now, tz);
  const dated = terms.filter((t) => t.start && t.end && t.start <= t.end);
  if (dated.length) {
    const inNow = dated.filter((t) => t.start <= today && today <= t.end);
    if (inNow.length) {
      inNow.sort((a, b) => daysOf(a) - daysOf(b) || b.start.localeCompare(a.start));
      // a semester between its quarters (the weekend after Q1): the quarter that just ended, else the next one
      const kids = dated.filter((t) => inNow[0].kids.includes(t.id));
      return (kids.length ? nearest(kids, today) : inNow[0]).id;
    }
    return nearest(dated, today).id;
  }
  let best = terms[terms.length - 1].id, at = 0;
  for (const t of terms) { const n = newest.get(t.id) ?? 0; if (n > at) { at = n; best = t.id; } }
  return best;
}

/** Of terms that aren't on today: the one that ended last (the shorter on the same day), else the first to start. */
function nearest(list: Term[], today: string): Term {
  const past = list.filter((t) => t.end < today).sort((a, b) => b.end.localeCompare(a.end) || daysOf(a) - daysOf(b));
  if (past.length) return past[0];
  return list.slice().sort((a, b) => a.start.localeCompare(b.start) || daysOf(a) - daysOf(b))[0];
}

/**
 * Everything the pages need about terms, in one step: each term's details looked up (only with more than one term),
 * teachers' copies made one, then the list and the current one. The bundle, the live grade check and Ask A.I. all
 * use this, so they always agree. `lookup` is periodInfo (wrapped by callers that need a time limit).
 */
export async function loadTerms(
  grades: Raw[],
  sections: Raw[],
  lookup: (ids: string[]) => Promise<Map<string, Raw>>,
  now = Date.now(),
  tz = "UTC"
): Promise<{ grades: Raw[]; alias: Map<string, string>; TERMS: Term[]; TERM: string }> {
  const ids = periodIdsOf(sections, grades);
  const info = ids.length > 1 ? await lookup(ids) : new Map<string, Raw>();
  const merged = mergeTerms(grades, info, sections);
  return { grades: merged.grades, alias: merged.alias, ...adaptTerms(merged.grades, merged.info, now, tz) };
}

/** The terms whose work counts in this one: itself and the terms inside it. null means every term (the whole course). */
export function termScope(terms: Term[], id: string): Set<string> | null {
  if (!id || id === "final") return null;
  const out = new Set<string>([id]);
  const walk = (tid: string) => { for (const k of terms.find((t) => t.id === tid)?.kids ?? []) if (!out.has(k)) { out.add(k); walk(k); } };
  walk(id);
  return out;
}
