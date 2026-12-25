// The admin panel's own sign-in (app.averages.io/admin). Nothing here has anything to do with a student's session: its
// own cookie, sealed for its own purpose, holding only which school it's for. No Schoology key or token is in it.
//
// Two halves, and both are needed on every request:
//   - the cookie: HttpOnly, same site only, no end date (so it goes with the browser), sealed for 30 minutes at a time
//   - a key only the tab has (sessionStorage), whose fingerprint is sealed inside the cookie
// Closing the tab loses its half, so the sign-in is over even though browsers keep cookies until they quit. Leaving the
// page also cuts the cookie down to LEAVING_S, which is just long enough for a refresh.

import { SCHOOL_ID } from "./schoolRules.ts";

export const ADMIN_COOKIE = "__Host-averages_admin";
export const ADMIN_PURPOSE = "school-admin-session";
export const TAB_HEADER = "X-Averages-Tab";
export const ADMIN_TTL_S = 30 * 60;
export const LEAVING_S = 20;
/** However long the tab stays open, Schoology is asked again after this. */
export const ADMIN_MAX_S = 8 * 60 * 60;

export interface AdminSession {
  /** The district's Schoology school id, and its name for the panel. */
  n: string;
  t: string;
  /** SHA-256 of the tab's key, in hex. */
  k: string;
  /** Unix seconds: when they signed in. */
  at: number;
}

const HEX64 = /^[0-9a-f]{64}$/;
export const isTabHash = (v: unknown): v is string => typeof v === "string" && HEX64.test(v);
export const validAdmin = (v: unknown): v is AdminSession => {
  const a = v as AdminSession;
  return !!a && typeof a === "object" && typeof a.n === "string" && SCHOOL_ID.test(a.n) && typeof a.t === "string" && isTabHash(a.k) && Number.isFinite(a.at) && a.at > 0;
};

export async function tabHash(key: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const adminCookie = (value: string): string => `${ADMIN_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict`;
export const clearAdminCookie = (): string => `${ADMIN_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

/** What Schoology's signed note says about an admin, kept in the launch cookie until they press Continue. */
export interface AdminNote {
  /** The district, its name, and the role the note was made for. */
  n: string; t: string; r: string;
  /** Why they can't use the panel, when they can't. */
  no?: "one_school" | "acting_as";
}

/**
 * Whether the note says this is an admin. Only a single, plain `is_admin` of "1" counts: missing, repeated, "true" or
 * anything else is a no. `values` reads one attribute from the signed part.
 *   one_school: an admin of one school inside a district can't change it for the others.
 *   acting_as: Schoology lets an admin act as someone else, and that isn't the person asking.
 */
export function adminNote(values: (name: string) => string[]): AdminNote | null {
  const is = values("is_admin"), one = (k: string) => { const v = values(k); return v.length === 1 ? v[0].trim() : ""; };
  if (is.length !== 1 || is[0] !== "1") return null;
  const n = one("school_nid"), r = one("role_id");
  if (!SCHOOL_ID.test(n) || !/^\d{1,20}$/.test(r)) return null;
  const building = values("building_nid"), acting = values("masquerading_uid");
  const empty = (v: string[]) => v.every((x) => x.trim() === "" || x.trim() === "0");
  return { n, r, t: one("school_title").slice(0, 80), ...(!empty(acting) ? { no: "acting_as" as const } : !empty(building) ? { no: "one_school" as const } : {}) };
}
