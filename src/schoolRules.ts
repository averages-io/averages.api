// What a school's admin turned off (app.averages.io/admin). One record per district, by its Schoology school id, in the
// US (SchoolRulesStore). Every signed-in request asks for its student's school (index.ts openGuarded), and the answer
// is what features are off for that request, so a switch is enforced here and not only hidden in the app.
//
// Pure rules first (no storage, no network), then the store, then the reader with its short memory.

import { DurableObject } from "cloudflare:workers";
import { featureOn, withFlags, type FeatureKey } from "./flags.ts";
import { endRenewals, type BillingEnv } from "./billing.ts";
import { isLocalRequest } from "./util.ts";

export const SWITCHES = ["plus", "ask", "bell", "cal", "lang", "canva", "drive", "sync", "photo", "board"] as const;
export type Switch = (typeof SWITCHES)[number];

/**
 * What each one can't work without. Without Sync across devices everyone is in Incognito, so whatever Incognito turns
 * off goes with it. Google Drive and OneDrive don't: in Incognito a student connects them in their own browser.
 */
export const NEEDS: Partial<Record<Switch, Switch>> = {
  plus: "sync", canva: "sync", photo: "sync", board: "sync",
  ask: "plus", bell: "plus", cal: "plus", lang: "plus",
};

/**
 * The ones an admin can turn off. What Averages Plus includes comes and goes with it: everyone pays the same, so
 * everyone gets the same.
 */
export const ADMIN_SWITCHES = SWITCHES.filter((k) => NEEDS[k] !== "plus");
export const isSwitch = (v: unknown): v is Switch => typeof v === "string" && (ADMIN_SWITCHES as readonly string[]).includes(v);

/** The switches (src/flags.ts) each one stands for. photo and sync have none of their own: index.ts handles them. */
export const FLAGS_OF: Record<Switch, FeatureKey[]> = {
  plus: ["billing"], ask: ["ai-ask"], bell: ["notifications-features"], cal: ["calendar-sync"], lang: ["server-translate"],
  canva: ["canva-integration"], drive: ["drive-integration", "onedrive-integration"], board: ["leaderboard"], sync: [], photo: [],
};

/** What the admin turned off, and when (ms). Nothing about who did it. */
export interface SchoolRecord { off: Partial<Record<Switch, number>> }
export const NOTHING_OFF: SchoolRecord = { off: {} };

/** Whether something works: it's on, and so is everything it needs. */
export const works = (r: SchoolRecord, k: Switch): boolean => !r.off[k] && (!NEEDS[k] || works(r, NEEDS[k]!));

/** Everything that's off for a student. `paid`: they're still in a month of Plus they paid for, so Plus being off doesn't reach its features yet. */
export function offFor(r: SchoolRecord, paid = false): Switch[] {
  return SWITCHES.filter((k) => !(paid && NEEDS[k] === "plus" && works(r, "sync")) && !works(r, k));
}

/** Since when something has been off (its own switch, or one it needs), or null while it works. */
export function offSince(r: SchoolRecord, k: Switch): number | null {
  const times: number[] = [];
  for (let at: Switch | undefined = k; at; at = NEEDS[at]) if (r.off[at]) times.push(r.off[at]!);
  return times.length ? Math.min(...times) : null;
}

const DAY_MS = 86_400_000;
/** What a student had stored for something that's off is kept this long, in case it's turned back on. Then it's deleted. */
export const KEEP_MS = 30 * DAY_MS;
/** How often each student's own clock looks at their school (src/inactivity.ts). Shorter than KEEP_MS, so none is missed. */
export const LOOK_MS = 7 * DAY_MS;

/* ── The store ──────────────────────────────────────────────────────── */

const clean = (v: unknown): SchoolRecord => {
  const off: SchoolRecord["off"] = {};
  const raw = (v as SchoolRecord | undefined)?.off;
  if (raw && typeof raw === "object") for (const k of ADMIN_SWITCHES) if (typeof raw[k] === "number" && raw[k]! > 0) off[k] = raw[k];
  return { off };
};

export class SchoolRulesStore extends DurableObject {
  async read(): Promise<SchoolRecord> { return clean(await this.ctx.storage.get("r")); }

  /** One switch. Turning off what's already off keeps the first time, so nobody's 30 days start again. */
  async set(school: string, k: Switch, on: boolean, now = Date.now()): Promise<SchoolRecord> {
    const r = await this.read();
    if (on) delete r.off[k];
    else r.off[k] ??= now;
    await this.ctx.storage.put({ r, school });
    // Plus off (its own switch, or sync, which it needs): nobody's plan renews. A day later, so turning it back on after
    // a wrong click changes nothing.
    if (works(r, "plus")) await this.ctx.storage.deleteAlarm();
    else if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now + DAY_MS);
    return r;
  }

  /** Once a day for as long as Plus is off: a plan someone kept going, or was paying for at that moment, doesn't renew either. */
  async alarm(): Promise<void> {
    const r = await this.read(), school = await this.ctx.storage.get<string>("school");
    if (works(r, "plus") || !school) return;
    try {
      // the admin panel was turned off since: schools' switches don't count, so nobody's plan is touched
      if (!panelOn(await withFlags(this.env as any), school, averagesSchools(this.env))) { await this.ctx.storage.setAlarm(Date.now() + DAY_MS); return; }
      const ended = await endRenewals(this.env as unknown as BillingEnv, school);
      if (ended) console.log("school_plus_renewals_ended", ended);
      await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
    } catch (err) {
      console.error("school_plus_renewals_failed", err instanceof Error ? err.message : String(err));
      await this.ctx.storage.setAlarm(Date.now() + DAY_MS / 24);
    }
  }
}

/* ── Reading it ─────────────────────────────────────────────────────── */

export interface SchoolRulesEnv { SCHOOL_RULES?: DurableObjectNamespace }
export interface SchoolRulesStub { read(): Promise<SchoolRecord>; set(school: string, k: Switch, on: boolean, now?: number): Promise<SchoolRecord> }
export const SCHOOL_ID = /^[1-9]\d{0,19}$/;

export function schoolRulesStore(env: SchoolRulesEnv, school: string, requestUrl: string): SchoolRulesStub {
  if (!env.SCHOOL_RULES) throw new Error("school_rules_not_bound");
  if (!SCHOOL_ID.test(school)) throw new Error("school_rules_bad_school");
  const ns = isLocalRequest(requestUrl) ? env.SCHOOL_RULES : env.SCHOOL_RULES.jurisdiction("us" as DurableObjectJurisdiction);
  return ns.get(ns.idFromName(school)) as unknown as SchoolRulesStub;
}

/**
 * How long one answer is used in this Worker copy without asking again. For the rest of the minute (RULES_WAIT_MS) it's
 * still used, and asked for again behind the request, so nobody waits. After that the request waits for a new answer: a
 * changed switch reaches everyone within a minute.
 */
export const RULES_KEEP_MS = 20_000;
export const RULES_WAIT_MS = 60_000;
/** When the store can't answer, the last answer still counts for this long. */
export const RULES_STALE_MS = 10 * 60_000;
const kept = new WeakMap<object, Map<string, { r: SchoolRecord; at: number; asked?: number }>>();
const keptFor = (env: SchoolRulesEnv) => { const ns = env.SCHOOL_RULES as unknown as object; let m = kept.get(ns); if (!m) kept.set(ns, (m = new Map())); return m; };

/** The school's record just written: this Worker copy uses it straight away. */
export function noteRules(env: SchoolRulesEnv, school: string, r: SchoolRecord, now = Date.now()): void {
  const m = keptFor(env);
  if (m.size > 5000) m.clear();
  m.set(school, { r, at: now });
}

/**
 * What a school turned off. Throws when it can't be known (then index.ts treats every switch as off, never as on).
 * behind: runs work after the answer is sent (waitUntil). Without it, an answer past RULES_KEEP_MS is waited for.
 */
export async function schoolRules(env: SchoolRulesEnv, school: string, requestUrl: string, behind?: (work: Promise<unknown>) => void, now = Date.now()): Promise<SchoolRecord> {
  if (!env.SCHOOL_RULES) return NOTHING_OFF;
  const hit = keptFor(env).get(school);
  if (hit && now - hit.at < RULES_KEEP_MS) return hit.r;
  const ask = async () => {
    const r = clean(await schoolRulesStore(env, school, requestUrl).read());
    // a switch changed here while this was being read: that newer answer stays
    if (keptFor(env).get(school) === hit) noteRules(env, school, r, now);
    return r;
  };
  if (hit && behind && now - hit.at < RULES_WAIT_MS) {
    if (now - (hit.asked ?? 0) >= 5000) {
      hit.asked = now;
      behind(ask().catch((err) => console.error("school_rules_unavailable", err instanceof Error ? err.message : String(err))));
    }
    return hit.r;
  }
  try {
    return await ask();
  } catch (err) {
    console.error("school_rules_unavailable", err instanceof Error ? err.message : String(err));
    if (hit && now - hit.at < RULES_STALE_MS) return hit.r;
    throw err;
  }
}

/** The Averages.io school's ids, from the settings. */
const averagesSchools = (env: any): string[] => (String(env.AVERAGES_SCHOOL_IDS ?? "").trim() || String(env.UNLIMITED_ASK_SCHOOLS ?? "")).split(",").map((x) => x.trim());

/** Whether schools' switches count at all: the admin-panel switch, or the Averages.io school while it's off. */
export function panelOn(env: object, school: string, averagesSchools: string[]): boolean {
  return SCHOOL_ID.test(school) && (featureOn(env, "admin-panel") || averagesSchools.includes(school));
}

/**
 * For work with no request (notifications, the calendar link): whether something is off for the student whose sealed
 * session this is. Null when it can't be known: then the work waits, and nothing is deleted.
 */
export async function schoolOffInBackground(env: any, session: { si?: string[] }, k: Switch, paid: () => Promise<boolean>): Promise<boolean | null> {
  const school = String(session.si?.[0] ?? "");
  if (!school) return false;
  const live = env.FEATURES ? env : await withFlags(env);
  if (!panelOn(live, school, averagesSchools(env))) return false;
  try {
    const r = await schoolRules(env, school, "https://api.averages.io");
    if (works(r, k)) return false;
    return offFor(r, r.off.plus && !r.off.sync ? await paid() : false).includes(k);
  } catch {
    return null;
  }
}

/** This request's answer (index.ts sets it): off for this student because of their school. */
export function schoolOff(env: object, k: Switch): boolean {
  const off = (env as { SCHOOL_OFF?: unknown }).SCHOOL_OFF;
  return Array.isArray(off) && off.includes(k);
}
