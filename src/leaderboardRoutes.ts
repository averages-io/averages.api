// /leaderboard: a class's leaderboard (leaderboard.ts). Opt in, Classic mode only, students in the class only.
//
//   GET    /leaderboard/:section        the board (joined), or how many have joined and names to pick from
//   POST   /leaderboard/:section/join   { name }: joins with a made-up name from the lists
//   POST   /leaderboard/:section/sync   works this student's points out from Schoology again, then the board
//   PUT    /leaderboard/:section        { name } and/or { bg }: a new made-up name, a background (Averages Plus)
//   DELETE /leaderboard/:section        leaves: their name and points are deleted. Works with the switch off.
import { Hono } from "hono";
import { getAssignments, getGrades, getSections, SchoologyError } from "./schoology.ts";
import { schoologyLocalMs } from "./adapt.ts";
import { adaptHistory, getHistory, turnInAssignments } from "./submit.ts";
import { periodIdsOf, periodInfo } from "./terms.ts";
import { schoologyZone } from "./sourceZone.ts";
import { BACKGROUNDS, gradeTotals, inTerm, monthEnds, monthOf, onTimePoints, OPENS_AT, spanOf, termEnds, type BoardAnswer, type Member, type Span, type Totals } from "./leaderboard.ts";
import { validName } from "./leaderboardNames.ts";
import type { Refusal, SpanKeys } from "./leaderboardStore.ts";
import { isDemoSession, isIncognitoSession, type SessionData } from "./session.ts";
import { isSandboxCreds } from "./reviewSandbox.ts";

type Raw = Record<string, any>;
const ID_RE = /^\d{1,20}$/;

/** A class's store (LeaderboardStore), as this file uses it. */
export interface BoardStore {
  board(uid: string, month: string, need?: number): Promise<BoardAnswer>;
  member(uid: string): Promise<Member | null>;
  join(uid: string, name: string, plus: boolean, span: SpanKeys, totals: Totals, now: number): Promise<Refusal | null>;
  update(uid: string, plus: boolean, span: SpanKeys, totals: Totals, now: number): Promise<boolean>;
  change(uid: string, to: { name?: string; bg?: string }, plus: boolean): Promise<Refusal | null>;
  leave(uid: string): Promise<void>;
  pretend(list: [string, Member][]): Promise<void>;
}
/** A student's own store: which classes they joined. */
export interface ClassesStore {
  classes(): Promise<string[]>;
  note(section: string): Promise<void>;
  drop(section: string): Promise<void>;
}

export interface LeaderboardDeps {
  requireSession: (c: any, next: () => Promise<void>) => Promise<Response | void>;
  fromOurApp: (c: any) => Response | null;
  studentTimeZone: (c: any) => string;
  board: (env: any, name: string, requestUrl: string) => BoardStore | null;
  classes: (env: any, uid: string, requestUrl: string) => ClassesStore | null;
  /** "yes": has Averages Plus. "free": billing is off, so every perk is free. */
  plus: (c: any) => Promise<"free" | "yes" | "no">;
  /** The Averages.io school's own classes open with one person, so it can be tried there. */
  alone: (c: any) => boolean;
}

/** Most turn-in histories one request reads (a Worker may make 50 calls in all). Settled ones are remembered, so the next request goes further. */
export const HISTORIES = 30;
/** Work that's past due can't earn on-time points any more, and the first on-time turn-in never changes: both are remembered in this Worker's memory. */
const SETTLED = new Map<string, { points: number; at: number } | null>();
const SETTLED_MOST = 20_000;
export function forgetSettled(): void { SETTLED.clear(); }

async function eachAtMost<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

/** This student's points in one class, from Schoology. */
export async function pointsFor(session: SessionData, section: Raw, zone: string, now = Date.now()): Promise<{ span: Span; totals: Totals }> {
  const id = String(section.id ?? section.section_id ?? "");
  const [grades, assignments] = await Promise.all([getGrades(session.uid, session) as Promise<Raw[]>, getAssignments(id, session) as Promise<Raw[]>]);
  const entry = grades.find((g) => String(g?.section_id ?? g?.id ?? "") === id);
  const own = periodIdsOf([section], []);
  const span = spanOf(section, entry, await periodInfo(own.length ? own : periodIdsOf([], entry ? [entry] : []), session, now), now, zone);
  const totals = gradeTotals(entry, assignments, span, zone);

  // on time: only work that has a due date and takes a turn-in on Schoology
  const byId = new Map(assignments.map((a) => [String(a?.id ?? ""), a]));
  const ask: { id: string; due: number; term: boolean }[] = [];
  const add = (got: { points: number; at: number } | null, term: boolean) => {
    if (!got) return;
    if (monthOf(got.at) === span.month) totals.month += got.points;
    if (term) totals.term += got.points;
  };
  const key = (a: { id: string; due: number }) => `${session.uid}:${a.id}:${a.due}`;
  const asked = new Set<string>();   // each assignment once
  for (const t of turnInAssignments({ [id]: assignments }, now)) {
    if (asked.has(t.id)) continue;
    asked.add(t.id);
    const a = byId.get(t.id), due = schoologyLocalMs(a?.due, zone);
    if (!due) continue;
    const term = inTerm(span, a?.grading_period, due, zone);
    // due before this month began and not this term's: it can't count in either
    if (!term && monthOf(due) < span.month) continue;
    const item = { id: t.id, due, term };
    if (SETTLED.has(key(item))) add(SETTLED.get(key(item))!, term);
    else ask.push(item);
  }
  if (ask.length > HISTORIES) totals.partial = true;
  await eachAtMost(ask.slice(0, HISTORIES), 6, async (a) => {
    let got: { points: number; at: number } | null = null;
    try {
      got = onTimePoints(adaptHistory(await getHistory(session, id, a.id, session.uid), session.uid, "UTC"), a.due);
    } catch (error) {
      // nothing turned in can come back as a 404; anything else is asked again next time
      if (!(error instanceof SchoologyError && error.status === 404)) { totals.partial = true; return; }
    }
    if (got || a.due < now - 60_000) {
      if (SETTLED.size >= SETTLED_MOST) SETTLED.clear();
      SETTLED.set(key(a), got);
    }
    add(got, a.term);
  });
  return { span, totals };
}

/** The reviewer signs in to a pretend school with nobody else in it: pretend classmates, so the board can be seen. */
const PRETEND: [string, string, number][] = [["Cosmic Waffle", "comp", 92], ["Turbo Potato", "", 87], ["Jazzy Octopus", "", 71], ["Sleepy Sloth", "", 60], ["Fancy Flamingo", "bus", 44], ["Polite Cactus", "", 32], ["Speedy Snail", "picnic", 21], ["Royal Taco", "notebook", 13], ["Tiny Dino", "", 10]];
function pretendMembers(span: SpanKeys, now: number): [string, Member][] {
  return PRETEND.map(([name, bg, points], i) => [`pretend${i}`, { name, bg, plus: !!bg, month: span.month, monthPoints: points, monthAt: now, term: span.term, termPoints: points * 3, termAt: now, at: now }]);
}

export function leaderboardRoutes(deps: LeaderboardDeps) {
  const app = new Hono<{ Variables: { session: SessionData } }>();

  const failed = (c: any, error: unknown) => {
    if (error instanceof SchoologyError) return c.json({ error: "schoology_error", status: error.status }, 502);
    console.error("leaderboard_failed", error instanceof Error ? error.message : String(error));
    return c.json({ error: "unexpected_error" }, 500);
  };
  /** Signed in, a real class id, and the stores. Leaving is allowed in Incognito. */
  const guard = async (c: any, next: () => Promise<void>) => {
    const session: SessionData = c.get("session");
    c.header("Cache-Control", "private, no-store");
    if (c.req.method !== "GET") { const foreign = deps.fromOurApp(c); if (foreign) return foreign; }
    if (isDemoSession(session)) return c.json({ error: "not_available_in_demo" }, 403);
    if (isIncognitoSession(session) && c.req.method !== "DELETE") return c.json({ error: "incognito_mode" }, 403);
    if (!ID_RE.test(c.req.param("section") ?? "")) return c.json({ error: "bad_class" }, 400);
    if (!storeOf(c)) return c.json({ error: "not_configured" }, 503);
    await next();
  };
  // the pretend school's stores have their own names, so they can never be a real class's
  const storeOf = (c: any) => deps.board(c.env, (isSandboxCreds(c.get("session")) ? "r:" : "s:") + c.req.param("section"), c.req.url);
  const mine = (c: any) => deps.classes(c.env, c.get("session").uid, c.req.url)!;
  const zoneOf = (c: any) => schoologyZone(c.get("session"), deps.studentTimeZone(c));
  const answer = async (c: any, zone: string, plus?: "free" | "yes" | "no") => {
    const now = Date.now(), [{ termEnd, ...board }, has] = await Promise.all([storeOf(c)!.board(c.get("session").uid, monthOf(now), deps.alone(c) ? 1 : OPENS_AT), plus ?? deps.plus(c)]);
    // when the month and the term are over (ms; null: Schoology gave no date), for "5 days left"
    return c.json({ ...board, ...(board.spans ? { ends: [monthEnds(now), termEnds(termEnd, zone)] } : {}), plus: has });
  };
  /** This class in the student's own list from Schoology, or null when they aren't in it. */
  const classOf = async (c: any): Promise<{ section: Raw | null; list: Raw[] }> => {
    const session: SessionData = c.get("session"), list = (await getSections(session.uid, session)) as Raw[];
    return { list, section: list.find((s) => String(s?.id ?? s?.section_id ?? "") === c.req.param("section")) ?? null };
  };
  const body = async (c: any): Promise<Raw | null> => {
    try { const b = await c.req.json(); return b && typeof b === "object" && !Array.isArray(b) ? b : null; } catch { return null; }
  };

  app.get("/:section", deps.requireSession, guard, async (c: any) => {
    try {
      const uid = c.get("session").uid;
      if (!(await storeOf(c)!.member(uid)) && !(await classOf(c)).section) return c.json({ error: "not_in_class" }, 403);
      return await answer(c, await zoneOf(c));
    } catch (error) { return failed(c, error); }
  });

  app.post("/:section/join", deps.requireSession, guard, async (c: any) => {
    const b = await body(c);
    if (!b || !validName(b.name)) return c.json({ error: "bad_name" }, 400);
    try {
      const session: SessionData = c.get("session"), { section } = await classOf(c);
      if (!section) return c.json({ error: "not_in_class" }, 403);
      const zone = await zoneOf(c), now = Date.now();
      const [{ span, totals }, plus] = await Promise.all([pointsFor(session, section, zone, now), deps.plus(c)]);
      const keys = { month: span.month, term: span.term, title: span.title, end: span.end };
      // noted first: a class that's noted but not joined is harmless, a joined one that isn't noted couldn't be deleted
      await mine(c).note(c.req.param("section"));
      if (isSandboxCreds(session)) await storeOf(c)!.pretend(pretendMembers(keys, now));
      const no = await storeOf(c)!.join(session.uid, b.name, plus !== "no", keys, totals, now);
      if (no) return c.json({ error: no }, 409);
      return await answer(c, zone, plus);
    } catch (error) { return failed(c, error); }
  });

  app.post("/:section/sync", deps.requireSession, guard, async (c: any) => {
    try {
      const session: SessionData = c.get("session"), store = storeOf(c)!;
      if (!(await store.member(session.uid))) return c.json({ error: "not_joined" }, 409);
      const { section, list } = await classOf(c);
      if (!section) {
        // dropped the class, or it ended (an empty list can be Schoology having a bad moment: nothing is deleted for that)
        if (list.length) { await store.leave(session.uid); await mine(c).drop(c.req.param("section")); }
        return c.json({ error: "not_in_class" }, 403);
      }
      const zone = await zoneOf(c), now = Date.now();
      const [{ span, totals }, plus] = await Promise.all([pointsFor(session, section, zone, now), deps.plus(c)]);
      const keys = { month: span.month, term: span.term, title: span.title, end: span.end };
      if (isSandboxCreds(session)) await store.pretend(pretendMembers(keys, now));
      await store.update(session.uid, plus !== "no", keys, totals, now);
      return await answer(c, zone, plus);
    } catch (error) { return failed(c, error); }
  });

  app.put("/:section", deps.requireSession, guard, async (c: any) => {
    const b = await body(c), keys = b ? Object.keys(b) : [];
    if (!b || !keys.length || keys.some((k) => k !== "name" && k !== "bg")) return c.json({ error: "invalid_body" }, 400);
    if ("name" in b && !validName(b.name)) return c.json({ error: "bad_name" }, 400);
    if ("bg" in b && b.bg !== "" && !BACKGROUNDS.includes(b.bg)) return c.json({ error: "bad_background" }, 400);
    try {
      const plus = await deps.plus(c);
      if (b.bg && plus === "no") return c.json({ error: "plus_required" }, 403);
      const no = await storeOf(c)!.change(c.get("session").uid, b, plus !== "no");
      if (no) return c.json({ error: no }, 409);
      return await answer(c, await zoneOf(c), plus);
    } catch (error) { return failed(c, error); }
  });

  app.delete("/:section", deps.requireSession, guard, async (c: any) => {
    try {
      await storeOf(c)!.leave(c.get("session").uid);
      await mine(c).drop(c.req.param("section"));
      return c.json({ ok: true });
    } catch (error) { return failed(c, error); }
  });

  return app;
}

/** Leaves every class (Delete account, Incognito, 6 months without use). Throws when one couldn't be left. */
export async function leaveAll(classes: ClassesStore, boardOf: (name: string) => BoardStore, uid: string): Promise<void> {
  for (const s of await classes.classes()) { await boardOf(s).leave(uid); await classes.drop(s); }
}
/** For the download of everything we keep: each class joined, with the name, background and totals in it. */
export async function myBoards(classes: ClassesStore, boardOf: (name: string) => BoardStore, uid: string) {
  const out: { classId: string; name: string; background: string; pointsThisMonth: number; pointsThisTerm: number }[] = [];
  for (const s of await classes.classes()) {
    const m = await boardOf(s).member(uid);
    if (m) out.push({ classId: s, name: m.name, background: m.bg, pointsThisMonth: m.monthPoints, pointsThisTerm: m.termPoints });
  }
  return out;
}
