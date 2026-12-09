// Storage for "Sync Across Devices": one small Durable Object per student.

import { DurableObject } from "cloudflare:workers";

export class SyncStore extends DurableObject {
  /** The stored string, or null when nothing is saved. */
  async getRecord(key: string): Promise<string | null> {
    const value = await this.ctx.storage.get<string>(key);
    return typeof value === "string" ? value : null;
  }

  async putRecord(key: string, value: string): Promise<void> {
    await this.ctx.storage.put(key, value);
  }

  /** Writes value only if the stored string is still `expected` (null: nothing stored). One object, one call: nothing lands in between. */
  async swapRecord(key: string, expected: string | null, value: string): Promise<boolean> {
    const now = await this.ctx.storage.get<string>(key);
    if ((typeof now === "string" ? now : null) !== expected) return false;
    await this.ctx.storage.put(key, value);
    return true;
  }

  /** Deletes one key and nothing else (the on-time streak, streak.ts). */
  async deleteKey(key: string): Promise<void> {
    await this.ctx.storage.delete(key);
  }

  /**
   * Deletes the record and everything else this object holds, so turning sync
   * off leaves nothing behind for this student.
   */
  async deleteRecord(_key: string): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
