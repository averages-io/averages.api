// Verified Averages emails, so we can reach students about their account (for example after a security problem).
// One Durable Object for the whole app (US jurisdiction) holds, per student, only the address they proved is theirs
// with a 6-digit code and when they proved it. Classic mode only: never for Incognito, and deleted when the student
// removes the address, switches to Incognito or deletes their account.

import { DurableObject } from "cloudflare:workers";

export interface EmailRow { uid: string; email: string; verifiedAt: string }

export class EmailList extends DurableObject {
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
}

/** The one list, or null where there's no EMAIL_LIST binding (a local setup without it: nothing is kept). */
export function emailList(ns: any, local: boolean): EmailListLike | null {
  if (!ns) return null;
  const n = local || typeof ns.jurisdiction !== "function" ? ns : ns.jurisdiction("us");
  return n.get(n.idFromName("all")) as EmailListLike;
}
