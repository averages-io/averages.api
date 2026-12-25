// Deleting a student's stored data after 6 months without using Averages.io.
//
// One small Durable Object per student holds their uid and the day they last used Averages.io (UTC, to the day), with
// an alarm for when that's 6 months ago. It's made the first time the student saves something on our servers (a
// request that writes to a Classic-only store, see index.ts), and every signed-in request after that moves it forward
// (at most once a day per Worker copy, see noteActivity). A student who never stores anything (Incognito) never gets
// one. When the alarm goes off it deletes everything Delete account deletes, unless:
//   - the student used Averages.io again meanwhile (the alarm is just moved),
//   - they have a subscription that hasn't ended (Plus: kept, and looked at again in a week),
//   - the billing store can't say (kept, looked at again in a week: never deleted on a guess),
//   - something couldn't be deleted (kept, tried again the next day).
// It also looks at the student's school once a week: 30 days after an admin turned something off (src/schoolRules.ts),
// what the student had stored for it is deleted.
// Billing records aren't part of it (the Privacy Policy keeps them for as long as the law asks).

import { DurableObject } from "cloudflare:workers";

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Six months, counted from the start of the last day used: 186 days. The last use was at most a day after that
 * start, so at least 185 days have passed, more than the longest six calendar months (184 days), with a day to spare
 * for a day whose note didn't reach the store.
 */
export const INACTIVE_MS = 186 * DAY_MS;
/** Plus not ended, or the billing store couldn't answer: look again this much later. */
export const RECHECK_MS = 7 * DAY_MS;
/** Something couldn't be deleted (or the deleting isn't set up): try again this much later. */
export const RETRY_MS = DAY_MS;

/** The record: who, and the start (UTC) of the last day they used Averages.io. */
export interface ActivityRecord {
  uid: string;
  day: number;
  /** Their district's Schoology school id, and what was already deleted because it turned something off (when it did). */
  school?: string;
  done?: Record<string, number>;
}

/** The same uids the rest of the API accepts: Schoology's numeric ids. */
const UID_RE = /^\d{1,20}$/;
export const validUid = (uid: unknown): uid is string => typeof uid === "string" && UID_RE.test(uid);

export const startOfDay = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;

/**
 * What the alarm does, given by index.ts when it loads (the deleting needs its stores and helpers):
 *   forget: deletes everything Delete account deletes; resolves to how many parts couldn't be deleted.
 *   subscription: true when the student has a subscription that hasn't ended, false when they don't; throws when
 *   the billing store can't be reached.
 */
export interface InactivityActions {
  forget(env: any, uid: string): Promise<number>;
  subscription(env: any, uid: string): Promise<boolean>;
  /** What the student's school turned off 30 days ago or more is deleted. Throws when it couldn't all be. */
  school?(env: any, uid: string, school: string, done: Record<string, number>, now: number): Promise<{ done: Record<string, number>; next: number; all: boolean }>;
}
let ACTIONS: InactivityActions | null = null;
export function setInactivityActions(actions: InactivityActions | null): void {
  ACTIONS = actions;
}
/** The actions in use (the tests put index.ts's back after trying fakes). */
export function inactivityActions(): InactivityActions | null {
  return ACTIONS;
}

export type InactivityOutcome = "none" | "moved" | "kept_plus" | "kept_unsure" | "retry" | "deleted" | "school";

export class InactivityStore extends DurableObject {
  /**
   * The student used Averages.io today. Never moves the day back. Without `create`, only a record that's already
   * there is moved (null when there's none): just using the app never starts one.
   */
  async touch(uid: string, now = Date.now(), create = false, school = ""): Promise<ActivityRecord | null> {
    if (!validUid(uid)) throw new Error("inactivity_bad_uid");
    const rec = await this.ctx.storage.get<ActivityRecord>("r");
    if (!rec && !create) return null;
    const day = Math.max(startOfDay(now), rec && rec.uid === uid ? rec.day : 0);
    const was = rec && rec.uid === uid ? rec : null, at = UID_RE.test(school) ? school : was?.school;
    const next: ActivityRecord = { uid, day, ...(at ? { school: at, ...(was?.school === at && was.done ? { done: was.done } : {}) } : {}) };
    if (!was || was.day !== day || was.school !== at) await this.ctx.storage.put("r", next);
    const due = day + INACTIVE_MS, alarm = await this.ctx.storage.getAlarm();
    // with a school: at least a look a week, and one that's already sooner stays
    if (at) { if (alarm === null || alarm <= now || alarm > Math.min(due, now + RECHECK_MS)) await this.ctx.storage.setAlarm(Math.min(due, now + RECHECK_MS)); }
    else if (alarm !== due) await this.ctx.storage.setAlarm(due);
    return next;
  }

  /**
   * The one-time start for students from before this existed: their clock starts on `since` (the day it shipped).
   * Only when nothing is stored yet, so it can never move anyone's last day back. True when it started one.
   */
  async arm(uid: string, since: number): Promise<boolean> {
    if (!validUid(uid) || !Number.isFinite(since) || since <= 0) throw new Error("inactivity_bad_arm");
    if (await this.ctx.storage.get<ActivityRecord>("r")) return false;
    const day = startOfDay(Math.min(since, Date.now()));
    await this.ctx.storage.put("r", { uid, day });
    await this.ctx.storage.setAlarm(day + INACTIVE_MS);
    return true;
  }

  /** What's stored (for Download your data and the tests), or null. */
  async state(): Promise<(ActivityRecord & { alarm: number | null }) | null> {
    const rec = await this.ctx.storage.get<ActivityRecord>("r");
    return rec ? { ...rec, alarm: await this.ctx.storage.getAlarm() } : null;
  }

  /** Gone: Delete account, or switching to Incognito (which deletes everything this would). */
  async forgetMe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /** Never throws: every path either deletes the record or sets the next alarm. */
  async alarm(): Promise<void> {
    await this.check();
  }

  /** The alarm's work, with its outcome (for the logs and the tests). */
  async check(now = Date.now()): Promise<InactivityOutcome> {
    const s = this.ctx.storage;
    let outcome: InactivityOutcome = "retry";
    try {
      const rec = await s.get<ActivityRecord>("r");
      if (!rec || !validUid(rec.uid) || !Number.isFinite(rec.day)) {
        // nothing (or nothing usable) to act on: nothing to keep either
        await s.deleteAll();
        return (outcome = "none");
      }
      const due = rec.day + INACTIVE_MS;
      const actions = ACTIONS;
      if (now < due) {
        if (!rec.school || !actions?.school) {
          await s.setAlarm(due);
          return (outcome = "moved");
        }
        const r = await actions.school(this.env, rec.uid, rec.school, rec.done ?? {}, now);
        // they may have used Averages.io meanwhile: only the list of what's done is written, onto what's there now
        const latest = await s.get<ActivityRecord>("r");
        if (!latest) return (outcome = "none");
        if (r.all) { await s.deleteAlarm(); await s.deleteAll(); return (outcome = "school"); }
        if (JSON.stringify(latest.done ?? {}) !== JSON.stringify(r.done)) await s.put("r", { ...latest, done: r.done });
        await s.setAlarm(Math.min(latest.day + INACTIVE_MS, r.next));
        return (outcome = "moved");
      }
      if (!actions) {
        await s.setAlarm(now + RETRY_MS);
        return (outcome = "retry");
      }
      let subscribed: boolean;
      try {
        subscribed = await actions.subscription(this.env, rec.uid);
      } catch (err) {
        console.error("inactivity_billing_unknown", err instanceof Error ? err.message : String(err));
        await s.setAlarm(now + RECHECK_MS);
        return (outcome = "kept_unsure");
      }
      if (subscribed !== false) {
        await s.setAlarm(now + RECHECK_MS);
        return (outcome = subscribed === true ? "kept_plus" : "kept_unsure");
      }
      // Asked again after the billing call: the student may have come back while it was answering.
      const again = await s.get<ActivityRecord>("r");
      if (!again || again.uid !== rec.uid || again.day !== rec.day) {
        if (again) await s.setAlarm(again.day + INACTIVE_MS);
        return (outcome = "moved");
      }
      let failed: number;
      try {
        failed = await actions.forget(this.env, rec.uid);
      } catch (err) {
        console.error("inactivity_forget_threw", err instanceof Error ? err.message : String(err));
        failed = 1;
      }
      if (failed) {
        await s.setAlarm(now + RETRY_MS);
        return (outcome = "retry");
      }
      // Came back while it was deleting: what they make now is theirs, so the clock starts again from that day.
      const after = await s.get<ActivityRecord>("r");
      if (after && after.day !== rec.day) {
        await s.setAlarm(after.day + INACTIVE_MS);
        return (outcome = "deleted");
      }
      await s.deleteAlarm();
      await s.deleteAll();
      return (outcome = "deleted");
    } catch (err) {
      console.error("inactivity_check_failed", err instanceof Error ? err.message : String(err));
      try {
        await s.setAlarm(now + RETRY_MS);
      } catch {
        /* Cloudflare retries a failed alarm by itself */
      }
      return (outcome = "retry");
    } finally {
      if (outcome !== "moved") console.log("inactivity_check", outcome);
    }
  }
}

/** What noteActivity needs: the student's InactivityStore. */
export interface ActivityStoreLike {
  touch(uid: string, now?: number, create?: boolean, school?: string): Promise<unknown>;
}

/* The day (UTC) this Worker copy last told each student's store (so a busy student costs one call per copy per day). */
const NOTED = new Map<string, number>();
const NOTED_MAX = 20000;

/**
 * The student is using Averages.io: their store hears about it, once per UTC day per Worker copy, so the day stored
 * is always the day they were last here.
 * `create` (a request that stores something): the record is started if there isn't one; noted separately, so a
 * plain request earlier doesn't hold it back. Resolves when told (or straight away when it was told recently).
 * Never throws: a store that can't be reached is tried again on the student's next request.
 */
export async function noteActivity(uid: string, store: () => ActivityStoreLike, now = Date.now(), create = false, school = ""): Promise<boolean> {
  if (!validUid(uid)) return false;
  const key = (create ? "c:" : "t:") + uid;
  const day = startOfDay(now);
  if (NOTED.get(key) === day) return false;
  if (NOTED.size >= NOTED_MAX) NOTED.delete(NOTED.keys().next().value as string);
  NOTED.set(key, day);
  try {
    await store().touch(uid, now, create, school);
    return true;
  } catch (err) {
    NOTED.delete(key);
    console.error("inactivity_touch_failed", err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** Tests, and Delete account / Incognito (so a student who comes back is noted again at once). */
export function forgetNoted(uid?: string): void {
  if (uid === undefined) NOTED.clear();
  else {
    NOTED.delete("t:" + uid);
    NOTED.delete("c:" + uid);
  }
}
