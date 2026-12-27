// Storage for class leaderboards, in the US. One small Durable Object per class, holding the students who joined it:
// their made-up name, background and two totals (leaderboard.ts Member). And one per student ("u:<uid>"), holding only
// which classes they joined, so Delete account, Incognito and 6 months without use can find and delete all of it.
import { DurableObject } from "cloudflare:workers";
import { OPENS_AT, STALE_MS, boardAnswer, withTotals, type BoardAnswer, type Member, type Totals } from "./leaderboard.ts";
import { THINGS, thingOf } from "./leaderboardNames.ts";

export interface SpanKeys { month: string; term: string; title?: string; end?: string }

/** Why a name or background wasn't saved. */
export type Refusal = "name_taken" | "not_joined";

export class LeaderboardStore extends DurableObject {
  private async members(): Promise<Map<string, Member>> {
    const out = new Map<string, Member>();
    for (const [k, v] of await this.ctx.storage.list<Member>({ prefix: "m:" })) out.set(k.slice(2), v);
    return out;
  }

  /** One alarm, for when the member untouched the longest goes stale. */
  private async clock(members: Map<string, Member>): Promise<void> {
    if (!members.size) { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); return; }
    await this.ctx.storage.setAlarm(Math.min(...[...members.values()].map((m) => m.at)) + STALE_MS);
  }

  /** The class's term as last worked out (its name, last day and Schoology's id), so reading the board asks Schoology nothing. */
  private async noteSpan(span: SpanKeys): Promise<void> {
    if (!span.term) return;
    const was = await this.ctx.storage.get<SpanKeys>("term"), end = span.end ?? "";
    if (was?.term !== span.term || was?.title !== span.title || (was?.end ?? "") !== end) await this.ctx.storage.put("term", { term: span.term, title: span.title ?? "", end });
  }

  async board(uid: string, month: string, need = OPENS_AT): Promise<BoardAnswer> {
    const t = await this.ctx.storage.get<SpanKeys>("term");
    return boardAnswer(await this.members(), uid, { month, term: t?.term ?? "", title: t?.title, end: t?.end }, need, THINGS);
  }

  /** Whether this student is in, and the name they go by. */
  async member(uid: string): Promise<Member | null> {
    return (await this.ctx.storage.get<Member>(`m:${uid}`)) ?? null;
  }

  async join(uid: string, name: string, plus: boolean, span: SpanKeys, totals: Totals, now: number): Promise<Refusal | null> {
    const all = await this.members();
    if (all.has(uid)) return null;
    if (this.taken(all, uid, name)) return "name_taken";
    const blank: Member = { name, bg: "", plus, month: "", monthPoints: 0, monthAt: now, term: "", termPoints: 0, termAt: now, at: now };
    const m = withTotals(blank, span, totals, now);
    await this.ctx.storage.put(`m:${uid}`, m);
    await this.noteSpan(span);
    await this.clock(all.set(uid, m));
    return null;
  }

  /** New totals for someone who's in (and whether they have Plus now). Someone who isn't stays out. */
  async update(uid: string, plus: boolean, span: SpanKeys, totals: Totals, now: number): Promise<boolean> {
    const all = await this.members(), m = all.get(uid);
    if (!m) return false;
    const next = { ...withTotals(m, span, totals, now), plus };
    await this.ctx.storage.put(`m:${uid}`, next);
    await this.noteSpan(span);
    await this.clock(all.set(uid, next));
    return true;
  }

  async change(uid: string, to: { name?: string; bg?: string }, plus: boolean): Promise<Refusal | null> {
    const all = await this.members(), m = all.get(uid);
    if (!m) return "not_joined";
    if (to.name !== undefined && this.taken(all, uid, to.name)) return "name_taken";
    await this.ctx.storage.put(`m:${uid}`, { ...m, plus, ...(to.name === undefined ? {} : { name: to.name }), ...(to.bg === undefined ? {} : { bg: to.bg }) });
    return null;
  }

  async leave(uid: string): Promise<void> {
    await this.ctx.storage.delete(`m:${uid}`);
    await this.clock(await this.members());
  }

  /** Two people never share an emoji, unless a class has used up every one. */
  private taken(all: Map<string, Member>, uid: string, name: string): boolean {
    const others = [...all].filter(([id]) => id !== uid).map(([, m]) => m.name);
    if (others.includes(name)) return true;
    const used = new Set(others.map(thingOf));
    return used.size < THINGS.length && used.has(thingOf(name));
  }

  /** The reviewer's pretend classmates (index.ts): only ever in the pretend school's own stores. */
  async pretend(list: [string, Member][]): Promise<void> {
    for (const [id, m] of list) await this.ctx.storage.put(`m:${id}`, m);
  }

  async alarm(): Promise<void> {
    const all = await this.members(), old = Date.now() - STALE_MS;
    for (const [id, m] of [...all]) if (m.at <= old) { await this.ctx.storage.delete(`m:${id}`); all.delete(id); }
    await this.clock(all);
  }

  /* ── The student's own store: which classes ── */

  async classes(): Promise<string[]> {
    return (await this.ctx.storage.get<string[]>("classes")) ?? [];
  }
  async note(section: string): Promise<void> {
    const list = await this.classes();
    if (!list.includes(section)) await this.ctx.storage.put("classes", [...list, section]);
  }
  async drop(section: string): Promise<void> {
    const list = (await this.classes()).filter((s) => s !== section);
    if (list.length) await this.ctx.storage.put("classes", list);
    else await this.ctx.storage.deleteAll();
  }
}
