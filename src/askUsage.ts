// Ask A.I.'s daily allowance, kept per student in a Durable Object (US jurisdiction) so every Worker copy sees the same
// count. It holds two values only: the UTC day and the neurons used that day. Never any question or answer text, and
// it deletes itself after the day ends.
import { DurableObject } from "cloudflare:workers";
import { DAILY_NEURONS, type AskCounter } from "./ask.ts";

/** The UTC day a time falls on, as "YYYY-MM-DD" (the allowance resets at midnight UTC, as Cloudflare's does). */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** The next midnight UTC after a time, in ms. */
export function nextUtcMidnight(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/** What the store keeps: the day and the neurons used on it. */
export interface UsageRecord { day: string; used: number }

/** Today's neurons used, given what was stored (an older day counts as nothing). */
export function usedToday(rec: UsageRecord | undefined, now: number): number {
  return rec && rec.day === utcDay(now) ? Math.max(0, Number(rec.used) || 0) : 0;
}

export class AskUsage extends DurableObject {
  /** The neurons left today, or -1 when the allowance is used up. */
  async take(now: number, limit: number): Promise<number> {
    const n = usedToday(await this.ctx.storage.get<UsageRecord>("u"), now);
    return n >= limit ? -1 : limit - n;
  }

  /** Adds what a question used; says today's total and what's left. */
  async spend(now: number, neurons: number, limit: number): Promise<{ used: number; left: number; limit: number }> {
    const n = usedToday(await this.ctx.storage.get<UsageRecord>("u"), now) + Math.max(0, Number(neurons) || 0);
    await this.ctx.storage.put("u", { day: utcDay(now), used: n } satisfies UsageRecord);
    // gone an hour after the day ends
    await this.ctx.storage.setAlarm(nextUtcMidnight(now) + 3600_000);
    return { used: n, left: Math.max(0, limit - n), limit };
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

/** What the counter needs from a student's store. */
export interface UsageStub {
  take(now: number, limit: number): Promise<number>;
  spend(now: number, neurons: number, limit: number): Promise<{ used: number; left: number; limit: number }>;
}

/**
 * The shared counter: one store per student. When a store can't answer, this copy's own count is used for that call,
 * so a Cloudflare hiccup slows nobody down (the store catches up on the next answer).
 */
export function storeCounter(stub: (uid: string) => UsageStub, fallback: AskCounter, limit = DAILY_NEURONS): AskCounter {
  return {
    async take(uid, now) {
      try { return await stub(uid).take(now, limit); } catch (err) {
        console.error("ask_usage_unavailable", String((err as Error)?.message ?? err).slice(0, 200));
        return fallback.take(uid, now);
      }
    },
    async spend(uid, now, neurons) {
      try { return await stub(uid).spend(now, neurons, limit); } catch (err) {
        console.error("ask_usage_unavailable", String((err as Error)?.message ?? err).slice(0, 200));
        return fallback.spend(uid, now, neurons);
      }
    },
  };
}
