// Verified Averages emails, so we can reach students about their account (for example after a security problem).
// One Durable Object for the whole app (US jurisdiction) holds, per student, only the address they proved is theirs
// with a 6-digit code and when they proved it. Classic mode only: never for Incognito, and deleted when the student
// removes the address, switches to Incognito or deletes their account.

import { DurableObject } from "cloudflare:workers";
import { sendFailure, type SendEmailBinding } from "./emailCode.ts";
import { replyToSender } from "./broadcast.ts";

export interface EmailRow { uid: string; email: string; verifiedAt: string }

/** An email to students@averages.io being sent, a batch at a time (src/broadcast.ts). Deleted once it's all gone. */
export interface Broadcast { id: string; sender: string; subject: string; text: string; html: string; test: boolean; /** as the sender wrote it, for the reply */ asSent?: string }
interface Job extends Broadcast { cursor: string; sent: number; failed: number; total: number; waits: number }
export const BATCH = 40;
const LIMIT_WAIT_MS = 60 * 60 * 1000;   // the sending limit was reached: try again in an hour
const MAX_WAITS = 72;                   // three days of that, then give up and say so

export class EmailList extends DurableObject<{ EMAIL?: SendEmailBinding; EMAIL_FROM?: string }> {
  private ready = false;
  private table(): void {
    if (this.ready) return;
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS emails (uid TEXT PRIMARY KEY, email TEXT NOT NULL, verified_at TEXT NOT NULL)");
    this.ready = true;
  }

  async set(uid: string, email: string, verifiedAt: string): Promise<void> {
    this.table();
    this.ctx.storage.sql.exec("INSERT INTO emails (uid, email, verified_at) VALUES (?, ?, ?) ON CONFLICT(uid) DO UPDATE SET email = excluded.email, verified_at = excluded.verified_at", uid, email, verifiedAt);
  }

  async get(uid: string): Promise<EmailRow | null> {
    this.table();
    const row = this.ctx.storage.sql.exec<{ uid: string; email: string; verified_at: string }>("SELECT uid, email, verified_at FROM emails WHERE uid = ?", uid).toArray()[0];
    return row ? { uid: row.uid, email: row.email, verifiedAt: row.verified_at } : null;
  }

  async remove(uid: string): Promise<void> {
    this.table();
    this.ctx.storage.sql.exec("DELETE FROM emails WHERE uid = ?", uid);
  }

  /**
   * Starts sending an email to everyone on the list (to the sender only for a test). One at a time: while one is
   * going out, another is turned down. The same email delivered twice (same Message-ID) is sent once.
   */
  async startBroadcast(b: Broadcast): Promise<{ started: boolean; total?: number; why?: "busy" | "repeat" }> {
    this.table();
    if (await this.ctx.storage.get<Job>("job")) return { started: false, why: "busy" };
    const seen = (await this.ctx.storage.get<string[]>("seenIds")) ?? [];
    if (b.id && seen.includes(b.id)) return { started: false, why: "repeat" };
    if (b.id) await this.ctx.storage.put("seenIds", [...seen, b.id].slice(-50));
    const total = b.test ? 1 : Number(this.ctx.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM emails").one().n);
    await this.ctx.storage.put("job", { ...b, cursor: "", sent: 0, failed: 0, total, waits: 0 } satisfies Job);
    await this.ctx.storage.setAlarm(Date.now());
    return { started: true, total };
  }

  async alarm(): Promise<void> {
    const job = await this.ctx.storage.get<Job>("job");
    if (!job) return;
    const email = this.env.EMAIL;
    const from = { email: this.env.EMAIL_FROM || "no-reply@averages.io", name: "Averages.io" };
    if (!email) { await this.finish(job, "Email sending isn't set up on the API, so nothing was sent."); return; }
    const to = job.test ? [{ uid: "", email: job.sender }] : await this.page(job.cursor, BATCH);
    for (const r of to) {
      try {
        await email.send({ to: r.email, from, subject: job.subject, text: job.text, html: job.html });
        job.sent++;
      } catch (err) {
        if (sendFailure(err).status === 429) {
          // the account's sending limit: keep our place and carry on later
          job.waits++;
          if (job.waits > MAX_WAITS) { await this.finish(job, "Stopped: the sending limit was still reached after three days of trying."); return; }
          await this.ctx.storage.put("job", job);
          await this.ctx.storage.setAlarm(Date.now() + LIMIT_WAIT_MS);
          return;
        }
        job.failed++;
        console.error(JSON.stringify({ event: "broadcast_send_failed", code: String((err as { code?: unknown })?.code ?? "") }));
      }
      if (r.uid) job.cursor = r.uid;
    }
    if (job.test || to.length < BATCH) { await this.finish(job, ""); return; }
    await this.ctx.storage.put("job", job);
    await this.ctx.storage.setAlarm(Date.now() + 1000);
  }

  /** Tells the sender how it went, then forgets the email. */
  private async finish(job: Job, problem: string): Promise<void> {
    await this.ctx.storage.delete("job");
    const email = this.env.EMAIL;
    if (!email) return;
    const lines = job.test
      ? [`Your test went only to you (${job.sender}), as students would see it. To send it to everyone, send it again without "TEST:" at the start of the subject.`]
      : [`Sent to ${job.sent} of ${job.total} student${job.total === 1 ? "" : "s"}.` + (job.failed ? ` ${job.failed} couldn't be delivered.` : "")];
    if (problem) lines.push(problem);
    const status = job.test ? "Test sent" : job.sent === 0 && job.total > 0 ? "Not sent" : problem || job.failed ? "Partly sent" : "Sent";
    try {
      await replyToSender(email, { from: this.env.EMAIL_FROM || "no-reply@averages.io", to: job.sender, subject: job.asSent || job.subject, messageId: job.id, status, lines });
    } catch (err) { console.error("broadcast_report_failed", err); }
  }

  /** A page of the list, in student-ID order, from after `after`. */
  async page(after: string, limit: number): Promise<EmailRow[]> {
    this.table();
    return this.ctx.storage.sql
      .exec<{ uid: string; email: string; verified_at: string }>("SELECT uid, email, verified_at FROM emails WHERE uid > ? ORDER BY uid LIMIT ?", after, limit)
      .toArray()
      .map((r) => ({ uid: r.uid, email: r.email, verifiedAt: r.verified_at }));
  }
}

export interface EmailListLike {
  set(uid: string, email: string, verifiedAt: string): Promise<void>;
  get(uid: string): Promise<EmailRow | null>;
  remove(uid: string): Promise<void>;
  page(after: string, limit: number): Promise<EmailRow[]>;
  startBroadcast(b: Broadcast): Promise<{ started: boolean; total?: number; why?: "busy" | "repeat" }>;
}

/** The one list, or null where there's no EMAIL_LIST binding (a local setup without it: nothing is kept). */
export function emailList(ns: any, local: boolean): EmailListLike | null {
  if (!ns) return null;
  const n = local || typeof ns.jurisdiction !== "function" ? ns : ns.jurisdiction("us");
  return n.get(n.idFromName("all")) as EmailListLike;
}
