// The Admin Panel (admin.averages.io): a district's System Admin signs in with Schoology and sets the look students
// see (logo, display name, accent color) on the district's own sub-domain (<name>.averages.io). Settings belong to
// the Schoology "school" (the district-level org Schoology puts every user in), so they apply to everyone in it.
// This file holds the parts with no I/O: cookies, the System Admin check, and what a valid setting looks like.
// The store is src/adminStore.ts, the routes src/adminRoutes.ts.

/** The sign-in in progress (request token + school address), like the student one but its own cookie and purpose. */
import { isHarmfulName } from "./wordFilter.ts";
export const ADMIN_OAUTH_COOKIE = "averages_sgy_admin";
export const ADMIN_OAUTH_PURPOSE = "admin-oauth";

/**
 * The admin's session. `__Host-`: only api.averages.io gets it. Holds who signed in and which Schoology school they
 * run, never a Schoology token: the panel doesn't read Schoology after sign-in, so there's nothing to keep.
 * 8 hours at most, so a role taken away in Schoology stops working by the next day. And it ends 5 minutes after the
 * panel's tab is closed: the open page checks in every minute (GET /admin/alive), and a session that hasn't been seen
 * for ADMIN_IDLE_SECONDS is refused (the cookie also runs out by then).
 */
export const ADMIN_COOKIE = "__Host-averages_admin";
export const ADMIN_PURPOSE = "admin-session";
export const ADMIN_TTL_SECONDS = 8 * 60 * 60;
export const ADMIN_IDLE_SECONDS = 5 * 60;
/** A session seen more recently than this isn't sealed again (saves a Set-Cookie on every request). */
export const ADMIN_RESEAL_SECONDS = 30;

/** A released sub-domain stays with its district this long, then anyone can claim it. */
export const HOLD_MS = 15 * 60 * 1000;

export interface AdminSession {
  /** Schoology user id of the admin. */
  uid: string;
  /** Schoology school id (the district org): whose settings these are. */
  school: string;
  /** The district's name in Schoology. */
  district: string;
  /** The Schoology address they signed in through. */
  domain: string;
  /** When they signed in (ms): the 8-hour limit counts from here. */
  at: number;
  /** When the panel last checked in (ms). */
  seen: number;
}

/** Whether a session is still good at `now`: within 8 hours of signing in, and seen within the last 5 minutes. */
export function adminSessionLive(s: AdminSession, now: number): boolean {
  return now - s.at < ADMIN_TTL_SECONDS * 1000 && now - s.seen < ADMIN_IDLE_SECONDS * 1000 && s.seen <= now + 60_000;
}

/** Seconds the sealed cookie may last from `now`: never past the 8 hours. */
export function adminSealSeconds(s: AdminSession, now: number): number {
  return Math.max(1, Math.min(ADMIN_IDLE_SECONDS, Math.floor((s.at + ADMIN_TTL_SECONDS * 1000 - now) / 1000)));
}

export function validAdminSession(v: unknown): v is AdminSession {
  const s = v as AdminSession;
  return !!s && typeof s === "object" && /^\d{1,20}$/.test(String(s.uid)) && /^\d{1,20}$/.test(String(s.school))
    && typeof s.district === "string" && typeof s.domain === "string" && Number.isFinite(s.at) && Number.isFinite(s.seen);
}

export interface PendingAdminSignIn {
  t: string; // request token
  s: string; // its secret
  d: string; // school domain
}

export function validPendingAdmin(v: unknown): v is PendingAdminSignIn {
  const p = v as PendingAdminSignIn;
  return !!p && typeof p === "object" && typeof p.t === "string" && !!p.t && typeof p.s === "string" && typeof p.d === "string" && !!p.d;
}

export function pendingAdminCookie(value: string, secure: boolean, maxAge: number): string {
  return [`${ADMIN_OAUTH_COOKIE}=${value}`, "Path=/auth/schoology", "HttpOnly", ...(secure ? ["Secure"] : []), "SameSite=Lax", `Max-Age=${maxAge}`].join("; ");
}

export function clearPendingAdminCookie(secure: boolean): string {
  return [`${ADMIN_OAUTH_COOKIE}=`, "Path=/auth/schoology", "HttpOnly", ...(secure ? ["Secure"] : []), "SameSite=Lax", "Max-Age=0"].join("; ");
}

/** Under `wrangler dev` (http) a __Host- cookie can't be set, so the local one has a plain name. */
export function adminCookieName(secure: boolean): string {
  return secure ? ADMIN_COOKIE : "averages_admin_dev";
}

export function adminCookie(value: string, secure: boolean, maxAge = ADMIN_IDLE_SECONDS): string {
  return [`${adminCookieName(secure)}=${value}`, "Path=/", "HttpOnly", ...(secure ? ["Secure"] : []), "SameSite=Lax", `Max-Age=${maxAge}`].join("; ");
}

export function clearAdminCookie(secure: boolean): string {
  return [`${adminCookieName(secure)}=`, "Path=/", "HttpOnly", ...(secure ? ["Secure"] : []), "SameSite=Lax", "Max-Age=0"].join("; ");
}

/**
 * A System Admin: a faculty role, not tied to one building, whose name says admin ("System Admin" by default;
 * districts can rename roles, so any title with "admin" counts). Schoology's API doesn't list a role's permissions,
 * so this is the closest check it allows. role_type 2 is a building-level role (a School Admin of one building):
 * those run one school, not the district, so they're turned away.
 */
/** "System Admin" (Schoology's own name), or a district's renamed one: "District Administrator", "Admin", "System Administrators". */
export const ADMIN_TITLE = /^(?:(?:system|district|district-wide|org|organization)\s+)?admin(?:istrator)?s?$/i;

export function isSystemAdminRole(role: { title?: unknown; faculty?: unknown; role_type?: unknown } | null | undefined): boolean {
  if (!role) return false;
  if (String(role.faculty ?? "0") !== "1" || String(role.role_type ?? "") === "2") return false;
  // the role's whole title, so "Administrative Assistant", "Admin Aide" or "Course Admin" don't count
  return ADMIN_TITLE.test(String(role.title ?? "").trim().replace(/\s+/g, " "));
}

// ---- sub-domains: the same rules as the panel's own check (index.html checkSd) ----
export const RESERVED = ["app", "api", "teach", "www", "admin", "mail", "send", "status", "support", "help", "docs", "blog", "cdn",
  "dev", "staging", "stage", "test", "beta", "alpha", "preview", "auth", "sso", "oauth", "id", "static", "assets", "m", "email", "smtp",
  "portal", "student", "students", "teacher", "teachers", "parent", "parents", "billing", "pay", "dashboard", "console", "ns1", "ns2", "mx"];
export const LOOKALIKE = ["schoology", "google", "microsoft", "canva", "login", "signin", "secure", "account", "password", "verify", "averages",
  "sch00logy", "schoo1ogy", "goog1e", "g00gle", "clever", "classlink", "powerschool", "canvas", "instructure", "office", "outlook", "onedrive",
  "icloud", "paypal", "logon", "signon"];

export type SubdomainError = "empty" | "characters" | "short" | "long" | "hyphen_edge" | "double_hyphen" | "unavailable";

/** Why a sub-domain name can't be used, or null. Lower-case it first. */
export function subdomainError(v: string): SubdomainError | null {
  if (!v) return "empty";
  if (!/^[a-z0-9-]*$/.test(v)) return "characters";
  if (v.length < 3) return "short";
  if (v.length > 30) return "long";
  if (v.startsWith("-") || v.endsWith("-")) return "hyphen_edge";
  if (v.includes("--")) return "double_hyphen";
  if (RESERVED.includes(v) || LOOKALIKE.some((w) => v.includes(w)) || isHarmfulName(v)) return "unavailable";
  return null;
}

// ---- branding ----
/** Display name: two parts with a fixed dot, like Averages.io (index.html checkName; 8 + 4 characters). */
export const NAME_RE = /^[A-Za-z0-9-]{2,8}(\.[A-Za-z0-9-]{1,4})?$/;
export const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const LOGO_MAX_BYTES = 1024 * 1024;

export interface LogoUpload {
  type: (typeof LOGO_TYPES)[number];
  bytes: Uint8Array;
  name: string;
}

export interface BrandingPatch {
  name?: string | null;
  color?: string | null;
  logo?: LogoUpload | null;
}

/** A logo as the panel sends it (a data: URL), checked by its first bytes, not just the type it claims. */
export function logoFromDataUrl(dataUrl: unknown, name: unknown): LogoUpload | string {
  if (typeof dataUrl !== "string") return "bad_logo";
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) return "bad_logo";
  if (m[2].length > Math.ceil(LOGO_MAX_BYTES / 3) * 4 + 4) return "logo_too_big";
  let bytes: Uint8Array;
  try {
    const bin = atob(m[2]);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    return "bad_logo";
  }
  if (bytes.length > LOGO_MAX_BYTES) return "logo_too_big";
  const type = sniffImage(bytes);
  if (!type || type !== m[1]) return "bad_logo";
  const size = imageSize(bytes, type);
  if (!size || size.w < 1 || size.h < 1) return "bad_logo";
  if (size.w > LOGO_MAX_SIDE || size.h > LOGO_MAX_SIDE || size.w * size.h > LOGO_MAX_PIXELS) return "logo_too_big";
  if (type === "image/jpeg") bytes = stripJpegMetadata(bytes);
  const clean = typeof name === "string" ? name.replace(/[^\w .()-]/g, "").trim().slice(0, 80) : "";
  return { type, bytes, name: clean || "logo.png" };
}

/** png / jpeg / webp from the file's own signature, or null. */
export function sniffImage(b: Uint8Array): LogoUpload["type"] | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

/** Largest logo side, and most pixels: a small file can't unpack into a huge image on students' pages. */
export const LOGO_MAX_SIDE = 4096;
export const LOGO_MAX_PIXELS = 16 * 1024 * 1024;

/** Width and height from the file's own header (PNG IHDR, JPEG SOF, WebP VP8/VP8L/VP8X), or null. */
export function imageSize(b: Uint8Array, type: LogoUpload["type"]): { w: number; h: number } | null {
  const u16be = (i: number) => (b[i] << 8) | b[i + 1];
  if (type === "image/png") {
    if (b.length < 24 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== "IHDR") return null;
    return { w: ((b[16] << 24) >>> 0) + (b[17] << 16) + (b[18] << 8) + b[19], h: ((b[20] << 24) >>> 0) + (b[21] << 16) + (b[22] << 8) + b[23] };
  }
  if (type === "image/webp") {
    if (b.length < 30) return null;
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === "VP8 ") return { w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff };
    if (chunk === "VP8L") return { w: 1 + (((b[22] & 0x3f) << 8) | b[21]), h: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    if (chunk === "VP8X") return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    return null;
  }
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: u16be(i + 5), w: u16be(i + 7) };
    i += 2 + u16be(i + 2);
  }
  return null;
}

/** A JPEG without its EXIF / XMP (APP1), IPTC (APP13) and comment segments: no camera details or GPS. */
export function stripJpegMetadata(b: Uint8Array): Uint8Array {
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const m = b[i + 1];
    if (m === 0xda) break; // the image data: everything from here is kept as is
    const end = i + 2 + ((b[i + 2] << 8) | b[i + 3]);
    if (end > b.length) return b;
    if (m !== 0xe1 && m !== 0xed && m !== 0xfe) keep.push(b.subarray(i, end));
    i = end;
  }
  keep.push(b.subarray(i));
  const out = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  let o = 0;
  for (const k of keep) { out.set(k, o); o += k.length; }
  return out;
}

/**
 * The panel's PUT body as a patch, or an error code. A field left out stays as it is; null resets it to the default.
 *   { name?: "Lincoln.hs" | null, color?: "#2F7BD1" | null, logo?: "data:image/png;base64,..." | null, logoName?: "crest.png" }
 */
export function brandingPatchFrom(body: unknown): BrandingPatch | string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "bad_request";
  const b = body as Record<string, unknown>;
  const out: BrandingPatch = {};
  if ("name" in b) {
    if (b.name === null || b.name === "") out.name = null;
    else if (typeof b.name === "string" && NAME_RE.test(b.name)) {
      if (isHarmfulName(b.name)) return "not_allowed";
      out.name = b.name;
    }
    else return "bad_name";
  }
  if ("color" in b) {
    if (b.color === null || b.color === "") out.color = null;
    else if (typeof b.color === "string" && COLOR_RE.test(b.color)) out.color = b.color.toUpperCase();
    else return "bad_color";
  }
  if ("logo" in b) {
    if (b.logo === null || b.logo === "") out.logo = null;
    else {
      const logo = logoFromDataUrl(b.logo, b.logoName);
      if (typeof logo === "string") return logo;
      out.logo = logo;
    }
  }
  if (!("name" in out) && !("color" in out) && !("logo" in out)) return "bad_request";
  return out;
}

/** What's kept per district (the logo's bytes are kept apart, under its own key). */
export interface Branding {
  name: string | null;
  color: string | null;
  logo: { v: number; type: string; name: string; size: number } | null;
}

export const NO_BRANDING: Branding = { name: null, color: null, logo: null };
