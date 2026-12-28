// Blueprints (blueprints.averages.app), the what-if grade site: how it gets a student's grades, and nothing else.
//
//   1. The student allows it once, in the app (PUT /blueprints/access). Kept as one small record beside their synced
//      settings: that they allowed it, since when, and which passes were used. Never a grade, never a sign-in.
//   2. Opening it, the app asks for a pass (POST /blueprints/pass): good once, for a minute. It goes to the other site
//      after the # of its address, which browsers don't send to any server.
//   3. Blueprints trades it for a key and the grades (POST /blueprints/open). The key can read classes and scores, for
//      at most 8 hours, in that tab. The Schoology sign-in is sealed inside it, like in the session cookie, and only
//      this API can open it.
//   4. The grades again later: GET /blueprints/grades with the key. They come from Schoology each time.
//
// A key stops early when the student turns Blueprints off, signs out, or signs out everywhere, when their school or
// ours turns it off, and when Schoology no longer takes the sign-in. The session cookie is never read on the routes
// Blueprints calls, and no other route takes a key.

import { adaptSchoologyGradebook, discussionsAsWork, type GradebookCategory } from "./adapt.ts";
import { getAssignments, getDiscussions, getGrades, getSections } from "./schoology.ts";
import { getGradingCategories } from "./extras.ts";
import { adaptCourses } from "./adapt.ts";
import { aliasWork, loadTerms, periodInfo, periodNames, termScope, type Term } from "./terms.ts";
import { openValue, sealValue, type SessionData } from "./session.ts";
import { asArray } from "./util.ts";

export const BLUEPRINTS_ORIGIN = "https://blueprints.averages.app";
/** Only while this API itself runs on localhost. */
export const BLUEPRINTS_DEV_ORIGIN = "http://localhost:8790";
/** The two routes Blueprints itself calls. Everything else belongs to the app. */
export const CALLED_BY_BLUEPRINTS = /^\/blueprints\/(open|grades)$/;

const PASS_TTL_S = 60;
const KEY_TTL_S = 8 * 60 * 60;
const PASS_PURPOSE = "blueprints-pass-v1", KEY_PURPOSE = "blueprints-key-v1";
/** The same number of classes the app's pages read. */
const CLASSES_AT_MOST = 12;

/* ── What the student allowed ───────────────────────────────────────── */

/** One key of the student's own store (src/syncStore.ts). `swap` writes only if nobody else has since it was read. */
export interface AccessStore {
  getRecord(key: string): Promise<string | null>;
  putRecord(key: string, value: string): Promise<void>;
  swapRecord(key: string, expected: string | null, value: string): Promise<boolean>;
  deleteKey(key: string): Promise<void>;
}
/** at: when it was allowed (ms). cut: keys made up to then no longer work (ms). used: passes used in the last minutes. */
export interface Access { at: number; cut: number; used: [string, number][] }

const accessKey = (uid: string) => `blueprints:${uid}`;
function readAccess(raw: string | null): Access | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Access>;
    if (typeof v.at !== "number" || !(v.at > 0)) return null;
    return {
      at: v.at,
      cut: typeof v.cut === "number" ? v.cut : 0,
      used: Array.isArray(v.used) ? v.used.filter((u): u is [string, number] => Array.isArray(u) && typeof u[0] === "string" && typeof u[1] === "number") : [],
    };
  } catch {
    return null;
  }
}
export const loadAccess = async (store: AccessStore, uid: string): Promise<Access | null> => readAccess(await store.getRecord(accessKey(uid)));
/** Allows it. Already allowed: stays as it is, so plans saved since then are kept. */
export async function allowAccess(store: AccessStore, uid: string, now = Date.now()): Promise<Access> {
  const had = await loadAccess(store, uid);
  if (had) return had;
  const fresh: Access = { at: now, cut: 0, used: [] };
  await store.putRecord(accessKey(uid), JSON.stringify(fresh));
  return fresh;
}
export const forgetAccess = (store: AccessStore, uid: string) => store.deleteKey(accessKey(uid));

/** Changes the record, however many requests are at it at once. null from `f`: leave it. */
async function edit(store: AccessStore, uid: string, f: (a: Access) => Access | null): Promise<boolean> {
  for (let n = 0; n < 5; n++) {
    const raw = await store.getRecord(accessKey(uid)), a = readAccess(raw), next = a && f(a);
    if (!next) return false;
    if (await store.swapRecord(accessKey(uid), raw, JSON.stringify(next))) return true;
  }
  return false;
}
/** Every key made up to now stops working (signing out). The student doesn't have to allow it again. */
export const endKeys = (store: AccessStore, uid: string, now = Date.now()) => edit(store, uid, (a) => ({ ...a, cut: now }));
/** Uses a pass up. False: it was used before (or Blueprints was turned off meanwhile). */
export const usePass = (store: AccessStore, uid: string, id: string, now = Date.now()) =>
  edit(store, uid, (a) => {
    const used = a.used.filter(([, until]) => until > now);
    return used.some(([u]) => u === id) ? null : { ...a, used: [...used, [id, now + 2 * PASS_TTL_S * 1000] as [string, number]].slice(-50) };
  });

/* ── Passes and keys ────────────────────────────────────────────────── */

/** What a letter is worth for the GPA, when the student changed it in the app. */
export type Points = Record<string, number>;
const LETTERS = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"];
/** All thirteen letters with a number from 0 to 10, or null for anything else. */
export function cleanPoints(v: unknown): Points | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const out: Points = {};
  for (const l of LETTERS) {
    const n = (v as Record<string, unknown>)[l];
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 10) return null;
    out[l] = Math.round(n * 100) / 100;
  }
  return out;
}

/** What's sealed in both. made: when (ms). allowed: the permission it was made under, so a new one doesn't revive it. */
export interface Grant { id: string; session: SessionData; made: number; allowed: number; points?: Points }
/** Only what reading grades takes: not the student's name, email or photo. */
function trimmed(session: SessionData): SessionData {
  const { p: _p, off: _off, schoolInc: _i, ...rest } = session;
  return rest as SessionData;
}
const isGrant = (v: unknown): v is Grant => {
  const g = v as Grant | null;
  return !!g && typeof g.id === "string" && typeof g.made === "number" && typeof g.allowed === "number" && !!g.session && typeof g.session.uid === "string" && typeof g.session.exp === "number";
};
export function makePass(session: SessionData, allowed: number, points: Points | null, secret: string, now = Date.now()): Promise<string> {
  const g: Grant = { id: crypto.randomUUID(), session: trimmed(session), made: now, allowed, ...(points ? { points } : {}) };
  return sealValue(g, secret, PASS_PURPOSE, PASS_TTL_S);
}
export async function openPass(token: string, secret: string): Promise<Grant | null> {
  const v = await openValue(token, secret, PASS_PURPOSE);
  return isGrant(v) ? v : null;
}
/** Never outlives the sign-in it came from. */
export function makeKey(pass: Grant, secret: string, now = Date.now()): Promise<string> {
  const left = pass.session.exp - Math.floor(now / 1000);
  return sealValue({ ...pass, made: now } satisfies Grant, secret, KEY_PURPOSE, Math.max(0, Math.min(KEY_TTL_S, left)));
}
export async function openKey(token: string, secret: string, now = Date.now()): Promise<Grant | null> {
  const v = await openValue(token, secret, KEY_PURPOSE);
  return isGrant(v) && v.session.exp * 1000 > now ? v : null;
}
/** Whether a pass or key still counts under the student's permission. */
export const stillAllowed = (g: Grant, a: Access | null): boolean => !!a && a.at === g.allowed && g.made > a.cut;

/**
 * Who this is, for keeping their plans apart from anyone else's on the same computer: always the same for a student,
 * and says nothing about them.
 */
export async function studentMark(uid: string, secret: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`blueprints-student\u0000${secret}\u0000${uid}`));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ── The grades, as Blueprints draws them ───────────────────────────── */

/** score null: not graded yet. at: graded, or due when it isn't (ms, 0: no date). */
export interface Work { id: string; t: string; s: number | null; p: number; at: number }
/**
 * each: every score counts the same, whatever it's out of (Schoology's calculation_type 1, "Percent"; 2 is "Total pts").
 * drop: how many of the lowest scores the teacher drops (drop_lowest).
 */
export interface Category { n: string; w: number; a: Work[]; each?: true; drop?: number }
/** pct: the grade Schoology itself shows for the class, or null when it shows none. */
export interface Class { id: string; n: string; per: string; pct: number | null; cats: Category[] }

type Raw = Record<string, any>;

/** One class's categories: what counts toward the grade in the term that's on, newest last. */
export function categoriesFor(gradebook: { categories: GradebookCategory[] }, scope: Set<string> | null, rules: Raw[] | null = null): Category[] {
  const shown = gradebook.categories.filter((k) => k.weight > 0);
  // how each one is averaged isn't in the gradebook: the same categories, in the same order (adaptSchoologyGradebook)
  const order = (r: Raw, i: number) => (Number.isFinite(Number(r?.delta ?? NaN)) ? Number(r.delta) : i);
  const same = (rules ?? []).map((r, i) => ({ r, o: order(r, i) })).filter(({ r }) => Number(r?.weight) > 0).sort((a, b) => a.o - b.o).map(({ r }) => r);
  const known = same.length === shown.length ? same : [];
  return shown
    .map((k, i) => ({
      ...(Number(known[i]?.calculation_type) === 1 ? { each: true as const } : {}),
      ...(Number(known[i]?.drop_lowest) > 0 ? { drop: Math.min(10, Math.floor(Number(known[i]!.drop_lowest))) } : {}),
      n: k.name,
      w: k.weight,
      a: k.assignments
        // excused work never counts, and work from another term isn't in this grade
        .filter((a) => !(a as { excused?: boolean }).excused && (!scope || !a.gp || scope.has(a.gp)))
        .map((a) => ({ id: a.id, t: a.title, s: a.graded && typeof a.score === "number" ? a.score : null, p: a.points, at: (a.graded ? a.gradedAt ?? a.due : a.due) ?? 0 })),
    }));
}

/** Schoology's own grade for the term (or the class, with one term). null: it doesn't show one. */
export function reportedGrade(entry: Raw | undefined, term: string): number | null {
  const finals = asArray(entry?.final_grade) as Raw[];
  const f = term ? finals.find((x) => String(x?.period_id ?? "") === term) : finals[0];
  const n = f?.grade === null || f?.grade === undefined || f?.grade === "" ? NaN : Number(f.grade);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Every class with its categories and scores, straight from Schoology. Throws SchoologyError when it can't say. */
export async function readGrades(session: SessionData, zoneP: Promise<string>, now = Date.now()): Promise<{ term: string; classes: Class[]; partial: boolean }> {
  let partial = false;
  const [sections, raw] = await Promise.all([getSections(session.uid, session), getGrades(session.uid, session)]) as [Raw[], Raw[]];
  const zone = await zoneP;
  let terms: { TERMS: Term[]; TERM: string } = { TERMS: [], TERM: "" }, grades = raw, alias = new Map<string, string>();
  try {
    const t = await loadTerms(raw, sections, (ids) => periodInfo(ids, session), now, zone);
    terms = t; grades = t.grades; alias = t.alias;
  } catch { /* one term, as the app does */ }
  const scope = terms.TERMS.length && terms.TERM ? termScope(terms.TERMS, terms.TERM) : null;
  const entries = new Map(grades.map((g) => [String(g?.section_id ?? g?.id ?? ""), g]));
  const { COURSES } = adaptCourses(sections, grades, { terms: terms.TERMS, term: terms.TERM });
  const classes = await Promise.all(COURSES.slice(0, CLASSES_AT_MOST).map(async (c): Promise<Class | null> => {
    const entry = entries.get(c.id);
    try {
      const [work, talks, cats] = await Promise.all([
        // a class whose list Schoology won't give still has its scores, from the grades
        getAssignments(c.id, session).catch((error) => { if (error?.status === 401) throw error; partial = true; return []; }),
        getDiscussions(c.id, session).catch(() => []),
        getGradingCategories(c.id, session).catch(() => null),
      ]) as [Raw[], Raw[], Raw[] | null];
      const book = adaptSchoologyGradebook({ categories: cats && cats.length ? cats : null, gradeEntry: entry, assignments: aliasWork(work.concat(discussionsAsWork(talks)), alias), tz: zone });
      return { id: c.id, n: String(c.name).slice(0, 120), per: String(c.period ?? "").slice(0, 12), pct: reportedGrade(entry, terms.TERM), cats: categoriesFor(book, scope, cats) };
    } catch (error) {
      if ((error as { status?: number })?.status === 401) throw error;
      partial = true;   // one class Schoology wouldn't give: the others still come
      return null;
    }
  }));
  const names = periodNames(grades);
  const term = terms.TERMS.find((t) => t.id === terms.TERM)?.title || (Object.values(names).length === 1 ? Object.values(names)[0]! : "");
  return { term: term.slice(0, 60), classes: classes.filter((c): c is Class => !!c), partial };
}
