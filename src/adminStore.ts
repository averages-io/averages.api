// The Admin Panel's records: one Durable Object for every district ("directory", US jurisdiction), so a sub-domain
// can only ever be claimed once (a Durable Object runs one request at a time). Keys:
//   b:<school>  Branding (name, color, logo info)
//   l:<school>  the logo's bytes (at most 1 MB; a Durable Object value can be 2 MB)
//   d:<school>  the district's sub-domain
//   h:<school>  the one name held for the district (only one at a time, so a district can't keep a pile of names)
//   s:<name>    who has that sub-domain: { school } claimed, or { school, until } released and held until then
// The logic is AdminDirectory, over any get/put/delete storage, so tests run it without Cloudflare.

import { DurableObject } from "cloudflare:workers";
import { HOLD_MS, NO_BRANDING, subdomainError, type Branding, type BrandingPatch } from "./admin.ts";

export interface StorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
}

interface Claim {
  school: string;
  until?: number;
}

export type ClaimResult = { ok: true; domain: string } | { ok: false; error: string };

export interface DistrictState {
  branding: Branding;
  domain: string | null;
}

export class AdminDirectory {
  private storage: StorageLike;
  private now: () => number;
  constructor(storage: StorageLike, now: () => number = Date.now) {
    this.storage = storage;
    this.now = now;
  }

  async state(school: string): Promise<DistrictState> {
    const [branding, domain] = await Promise.all([this.storage.get<Branding>(`b:${school}`), this.storage.get<string>(`d:${school}`)]);
    return { branding: branding ?? { ...NO_BRANDING }, domain: domain ?? null };
  }

  async setBranding(school: string, patch: BrandingPatch): Promise<DistrictState> {
    const cur = (await this.storage.get<Branding>(`b:${school}`)) ?? { ...NO_BRANDING };
    const next: Branding = { ...cur };
    if ("name" in patch) next.name = patch.name ?? null;
    if ("color" in patch) next.color = patch.color ?? null;
    if ("logo" in patch) {
      if (patch.logo) {
        await this.storage.put(`l:${school}`, patch.logo.bytes);
        // v changes with every upload, so the logo's address changes and browsers never show an old one
        next.logo = { v: this.now(), type: patch.logo.type, name: patch.logo.name, size: patch.logo.bytes.length };
      } else {
        await this.storage.delete(`l:${school}`);
        next.logo = null;
      }
    }
    if (!next.name && !next.color && !next.logo) await this.storage.delete(`b:${school}`);
    else await this.storage.put(`b:${school}`, next);
    return this.state(school);
  }

  async logo(school: string): Promise<{ bytes: Uint8Array; type: string; v: number } | null> {
    const b = await this.storage.get<Branding>(`b:${school}`);
    if (!b?.logo) return null;
    const bytes = await this.storage.get<Uint8Array>(`l:${school}`);
    return bytes ? { bytes, type: b.logo.type, v: b.logo.v } : null;
  }

  /** Whether this district could claim the name now (its own current name counts as fine). */
  async check(school: string, raw: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const name = String(raw ?? "").trim().toLowerCase();
    const bad = subdomainError(name);
    if (bad) return { ok: false, error: bad };
    const claim = await this.storage.get<Claim>(`s:${name}`);
    if (claim && claim.school !== school && this.live(claim)) return { ok: false, error: "taken" };
    return { ok: true };
  }

  /** Claims a name for the district. Its old name (if any) is released and held for it for HOLD_MS. */
  async claim(school: string, raw: string): Promise<ClaimResult> {
    const name = String(raw ?? "").trim().toLowerCase();
    const ok = await this.check(school, name);
    if (!ok.ok) return ok;
    const old = await this.storage.get<string>(`d:${school}`);
    if (old === name) return { ok: true, domain: name };
    if ((await this.storage.get<string>(`h:${school}`)) === name) await this.storage.delete(`h:${school}`);
    if (old) await this.hold(school, old);
    await this.storage.put(`s:${name}`, { school } satisfies Claim);
    await this.storage.put(`d:${school}`, name);
    return { ok: true, domain: name };
  }

  /** Back to no sub-domain; the name is held for the district for HOLD_MS. */
  async release(school: string): Promise<void> {
    const old = await this.storage.get<string>(`d:${school}`);
    if (!old) return;
    await this.hold(school, old);
    await this.storage.delete(`d:${school}`);
  }

  /** The district on a sub-domain (claimed, not just held), or null. */
  async schoolOf(raw: string): Promise<string | null> {
    const name = String(raw ?? "").trim().toLowerCase();
    if (subdomainError(name)) return null;
    const claim = await this.storage.get<Claim>(`s:${name}`);
    return claim && claim.until === undefined ? claim.school : null;
  }

  private live(c: Claim): boolean {
    return c.until === undefined || c.until > this.now();
  }

  /** Holds `name` for the district; a name it held before is let go at once (one hold per district). */
  private async hold(school: string, name: string): Promise<void> {
    const prev = await this.storage.get<string>(`h:${school}`);
    if (prev && prev !== name) {
      const c = await this.storage.get<Claim>(`s:${prev}`);
      if (c && c.school === school && c.until !== undefined) await this.storage.delete(`s:${prev}`);
    }
    await this.storage.put(`s:${name}`, { school, until: this.now() + HOLD_MS } satisfies Claim);
    await this.storage.put(`h:${school}`, name);
  }
}

/** The Durable Object: AdminDirectory over its own storage. */
export class AdminStore extends DurableObject {
  private dir = new AdminDirectory(this.ctx.storage as unknown as StorageLike);
  state(school: string) { return this.dir.state(school); }
  setBranding(school: string, patch: BrandingPatch) { return this.dir.setBranding(school, patch); }
  logo(school: string) { return this.dir.logo(school); }
  check(school: string, name: string) { return this.dir.check(school, name); }
  claim(school: string, name: string) { return this.dir.claim(school, name); }
  release(school: string) { return this.dir.release(school); }
  schoolOf(name: string) { return this.dir.schoolOf(name); }
}

/** What routes use: the Durable Object's stub, or an AdminDirectory in tests. */
export interface AdminStoreApi {
  state(school: string): Promise<DistrictState>;
  setBranding(school: string, patch: BrandingPatch): Promise<DistrictState>;
  logo(school: string): Promise<{ bytes: Uint8Array; type: string; v: number } | null>;
  check(school: string, name: string): Promise<{ ok: true } | { ok: false; error: string }>;
  claim(school: string, name: string): Promise<ClaimResult>;
  release(school: string): Promise<void>;
  schoolOf(name: string): Promise<string | null>;
}
