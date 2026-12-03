// The Admin Panel (admin.averages.io): a district's System Admin signs in with Schoology and sets the look students
// see (logo, display name, accent color) on the district's own sub-domain (<name>.averages.io). Settings belong to
// the Schoology "school" (the district-level org Schoology puts every user in), so they apply to everyone in it.
// This file holds the parts with no I/O: cookies, the System Admin check, and what a valid setting looks like.
// The store is src/adminStore.ts, the routes src/adminRoutes.ts.

/** The sign-in in progress (request token + school address), like the student one but its own cookie and purpose. */
export const ADMIN_OAUTH_COOKIE = "averages_sgy_admin";
export const ADMIN_OAUTH_PURPOSE = "admin-oauth";

/**
 * The admin's session. `__Host-`: only api.averages.io gets it. Holds who signed in and which Schoology school they
 * run, never a Schoology token: the panel doesn't read Schoology after sign-in, so there's nothing to keep.
 * 8 hours, so a role taken away in Schoology stops working by the next day.
 */
export const ADMIN_COOKIE = "__Host-averages_admin";
export const ADMIN_PURPOSE = "admin-session";
export const ADMIN_TTL_SECONDS = 8 * 60 * 60;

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
}

export function validAdminSession(v: unknown): v is AdminSession {
  const s = v as AdminSession;
  return !!s && typeof s === "object" && /^\d{1,20}$/.test(String(s.uid)) && /^\d{1,20}$/.test(String(s.school))
    && typeof s.district === "string" && typeof s.domain === "string";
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

export function adminCookie(value: string, secure: boolean): string {
  return [`${adminCookieName(secure)}=${value}`, "Path=/", "HttpOnly", ...(secure ? ["Secure"] : []), "SameSite=Lax", `Max-Age=${ADMIN_TTL_SECONDS}`].join("; ");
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
export function isSystemAdminRole(role: { title?: unknown; faculty?: unknown; role_type?: unknown } | null | undefined): boolean {
  if (!role) return false;
  return String(role.faculty ?? "0") === "1" && String(role.role_type ?? "") !== "2" && /admin/i.test(String(role.title ?? ""));
}

// ---- sub-domains: the same rules as the panel's own check (index.html checkSd) ----
export const RESERVED = ["app", "api", "teach", "www", "admin", "mail", "send", "status", "support", "help", "docs", "blog", "cdn"];
export const LOOKALIKE = ["schoology", "google", "microsoft", "canva", "login", "signin", "secure", "account", "password", "verify", "averages"];

export type SubdomainError = "empty" | "characters" | "short" | "long" | "hyphen_edge" | "double_hyphen" | "unavailable";

/** Why a sub-domain name can't be used, or null. Lower-case it first. */
export function subdomainError(v: string): SubdomainError | null {
  if (!v) return "empty";
  if (!/^[a-z0-9-]*$/.test(v)) return "characters";
  if (v.length < 3) return "short";
  if (v.length > 30) return "long";
  if (v.startsWith("-") || v.endsWith("-")) return "hyphen_edge";
  if (v.includes("--")) return "double_hyphen";
  if (RESERVED.includes(v) || LOOKALIKE.some((w) => v.includes(w))) return "unavailable";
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
    else if (typeof b.name === "string" && NAME_RE.test(b.name)) out.name = b.name;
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
