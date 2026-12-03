// The Admin Panel's routes (see src/admin.ts for what it is).
//
// Sign-in (same Schoology app and key as students; only a System Admin gets in):
//   GET  /auth/schoology/admin-start?domain=   -> Schoology's Approve page
//   Schoology -> app.averages.io/auth/schoology/callback -> GET /auth/schoology/callback, which hands an admin
//   sign-in (its own cookie) to adminCallback here -> admin.averages.io/app
// The panel (admin.averages.io, credentials: "include"):
//   GET    /admin/me                       the district's settings, or 401
//   PUT    /admin/branding                 { name?, color?, logo?, logoName? } (null = back to the default)
//   GET    /admin/subdomain/check?name=    { ok } or { ok: false, error }
//   PUT    /admin/subdomain                { name }  claim / change (the old name is held 15 minutes)
//   DELETE /admin/subdomain                revert to no sub-domain (held 15 minutes)
//   DELETE /admin/session                  sign out
//   GET    /admin/alive                    the open panel checks in (a closed tab's session ends 5 minutes later)
// Students' app (public data only):
//   GET /branding/site/:name      the look on <name>.averages.io, or 404
//   GET /branding/mine            the look for the signed-in student's school (only while it has a sub-domain)
//   GET /branding/logo/:school/:v the logo image

import { Hono } from "hono";
import {
  ADMIN_OAUTH_COOKIE, ADMIN_OAUTH_PURPOSE, ADMIN_PURPOSE, ADMIN_RESEAL_SECONDS, adminSealSeconds, adminSessionLive,
  adminCookie, adminCookieName, brandingPatchFrom, clearAdminCookie, clearPendingAdminCookie, isSystemAdminRole,
  pendingAdminCookie, validAdminSession, validPendingAdmin, type AdminSession, type Branding,
} from "./admin.ts";
import type { AdminStoreApi, DistrictState } from "./adminStore.ts";
import { OAuthError, OAUTH_TTL_SECONDS, accessToken, authorizeUrl, consumerFrom, requestToken, sameToken, schoolDomain, type Consumer } from "./schoologySignin.ts";
import { getMe, schoologyGet, SchoologyError, type SchoologyUser } from "./schoology.ts";
import { homeCookie, openValue, readCookie, sealValue, type SessionData } from "./session.ts";
import { featureOn } from "./flags.ts";

export const ADMIN_ORIGIN = "https://admin.averages.io";
/** The panel under local testing (demo/serve.py style static server). */
export const DEV_ADMIN_ORIGIN = "http://localhost:8765";

export interface AdminDeps {
  isLocal(url: string): boolean;
  store(env: any, url: string): AdminStoreApi | null;
  /** The student's session (for /branding/mine), or null. */
  studentSession(c: any): Promise<SessionData | null>;
  /** Where the home hint cookie is set (".averages.io"); none under wrangler dev. */
  cookieDomain?: string;
  /** Tests: the clock (ms). */
  now?: () => number;
  /** Tests: stand-ins for Schoology. */
  schoology?: {
    requestToken?: (consumer: Consumer) => Promise<{ token: string; secret: string }>;
    accessToken?: (consumer: Consumer, req: { token: string; secret: string }) => Promise<{ token: string; secret: string }>;
    get?: <T>(path: string, creds: any) => Promise<T>;
  };
}

const adminOrigin = (deps: AdminDeps, url: string) => (deps.isLocal(url) ? DEV_ADMIN_ORIGIN : ADMIN_ORIGIN);
const secureOf = (deps: AdminDeps, url: string) => !deps.isLocal(url);

function back(c: any, deps: AdminDeps, code: string, detail?: unknown) {
  const status = detail instanceof SchoologyError || detail instanceof OAuthError ? (detail as any).status : undefined;
  console.log(JSON.stringify({ event: "admin_signin_back", code, ...(status ? { status } : {}) }));
  return c.redirect(`${adminOrigin(deps, c.req.url)}/?signin_error=${encodeURIComponent(code)}`, 302);
}

/** GET /auth/schoology/admin-start?domain= */
export async function adminStart(c: any, deps: AdminDeps) {
  c.header("Cache-Control", "no-store");
  const consumer = consumerFrom(c.env);
  if (!consumer) return back(c, deps, "not_configured");
  if (!featureOn(c.env, "admin-panel") || !featureOn(c.env, "schoology-oauth")) return back(c, deps, "feature_off");
  if (!c.env.SESSION_SECRET) return back(c, deps, "server_misconfigured");
  const domain = schoolDomain(c.req.query("domain"));
  if (!domain) return back(c, deps, "unknown_school");
  try {
    const req = await (deps.schoology?.requestToken ?? requestToken)(consumer);
    const sealed = await sealValue({ t: req.token, s: req.secret, d: domain }, c.env.SESSION_SECRET, ADMIN_OAUTH_PURPOSE, OAUTH_TTL_SECONDS);
    c.header("Set-Cookie", pendingAdminCookie(sealed, secureOf(deps, c.req.url), OAUTH_TTL_SECONDS));
    // the same callback page as students: the API tells the two apart by which sign-in cookie matches the token
    const appOrigin = deps.isLocal(c.req.url) ? "http://localhost:3000" : "https://app.averages.io";
    return c.redirect(authorizeUrl(domain, req.token, `${appOrigin}/auth/schoology/callback`), 302);
  } catch (error) {
    if (!(error instanceof OAuthError)) console.error("admin_signin_start_failed", error);
    return back(c, deps, error instanceof OAuthError ? error.code : "schoology_error", error);
  }
}

/**
 * Called first by GET /auth/schoology/callback: an admin sign-in (its cookie's request token is the one Schoology
 * sent back) is finished here; anything else returns null and the student sign-in carries on.
 */
export async function adminCallback(c: any, deps: AdminDeps): Promise<Response | null> {
  const sealed = readCookie(c.req.header("Cookie") ?? null, ADMIN_OAUTH_COOKIE);
  if (!sealed || !c.env.SESSION_SECRET) return null;
  const pending = await openValue(sealed, c.env.SESSION_SECRET, ADMIN_OAUTH_PURPOSE);
  const token = c.req.query("oauth_token") ?? "";
  if (!validPendingAdmin(pending) || !token || !sameToken(token, pending.t)) return null;
  const secure = secureOf(deps, c.req.url);
  c.header("Set-Cookie", clearPendingAdminCookie(secure), { append: true });
  c.header("Cache-Control", "no-store");
  const consumer = consumerFrom(c.env);
  if (!consumer) return back(c, deps, "not_configured");
  if (!featureOn(c.env, "admin-panel")) return back(c, deps, "feature_off");
  const get = deps.schoology?.get ?? schoologyGet;
  let creds: any;
  try {
    const acc = await (deps.schoology?.accessToken ?? accessToken)(consumer, { token: pending.t, secret: pending.s });
    creds = { key: consumer.key, secret: consumer.secret, token: acc.token, tokenSecret: acc.secret };
  } catch (error) {
    return back(c, deps, error instanceof OAuthError && error.code === "schoology_refused" ? "schoology_refused_token" : "schoology_error", error);
  }
  try {
    const me = (deps.schoology?.get ? await get<SchoologyUser>("/users/me", creds) : await getMe(creds)) as SchoologyUser & { school_id?: unknown };
    const uid = String(me.uid ?? me.id ?? "");
    const school = String(me.school_id ?? "");
    if (!/^\d{1,20}$/.test(uid)) return back(c, deps, "no_user_id");
    if (!/^\d{1,20}$/.test(school)) return back(c, deps, "no_school");
    const roleId = String(me.role_id ?? "");
    const role = /^\d{1,20}$/.test(roleId) ? await get<{ title?: string; faculty?: unknown; role_type?: unknown }>(`/roles/${roleId}`, creds).catch(() => null) : null;
    if (!isSystemAdminRole(role)) return back(c, deps, "not_admin");
    const info = await get<{ title?: string }>(`/schools/${school}`, creds).catch(() => null);
    const district = typeof info?.title === "string" ? info.title.slice(0, 200) : "";
    const now = nowOf(deps);
    const session: AdminSession = { uid, school, district, domain: pending.d, at: now, seen: now };
    const ttl = adminSealSeconds(session, now);
    const value = await sealValue(session, c.env.SESSION_SECRET, ADMIN_PURPOSE, ttl);
    c.header("Set-Cookie", adminCookie(value, secure, ttl), { append: true });
    console.log(JSON.stringify({ event: "admin_signin_ok" }));
    return c.redirect(`${adminOrigin(deps, c.req.url)}/app`, 302);
  } catch (error) {
    if (error instanceof SchoologyError) return back(c, deps, error.status === 401 || error.status === 403 ? "schoology_refused_profile" : "schoology_error", error);
    console.error("admin_signin_callback_failed", error);
    return back(c, deps, "schoology_error");
  }
}

/** Biggest PUT /admin/branding body: a 1 MB logo as base64, plus the rest. */
const MAX_BODY = 1_500_000;

/** The request's body as text, or null once it passes `max` bytes. */
async function readLimited(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.byteLength; }
  return new TextDecoder().decode(all);
}

/** The district's sub-domain for a Schoology school id, or null. Never throws. */
export async function homeOf(deps: AdminDeps, env: any, url: string, school: unknown): Promise<string | null> {
  const id = String(school ?? "");
  if (!/^\d{1,20}$/.test(id)) return null;
  const store = deps.store(env, url);
  if (!store) return null;
  try { return (await store.state(id)).domain || null; } catch { return null; }
}

/** Sets (or clears) the student's home hint: their district's sub-domain. Not under wrangler dev (no averages.io there). */
export function setHome(c: any, deps: AdminDeps, name: string | null): void {
  if (!deps.cookieDomain || deps.isLocal(c.req.url)) return;
  c.header("Set-Cookie", homeCookie(deps.cookieDomain, name), { append: true });
}

const nowOf = (deps: AdminDeps) => (deps.now ? deps.now() : Date.now());

/** The admin's session if it's still live (8 hours, and seen in the last 5 minutes). */
async function adminSession(c: any, deps: AdminDeps): Promise<AdminSession | null> {
  if (!c.env.SESSION_SECRET) return null;
  const raw = readCookie(c.req.header("Cookie") ?? null, adminCookieName(secureOf(deps, c.req.url)));
  if (!raw) return null;
  const v = await openValue(raw, c.env.SESSION_SECRET, ADMIN_PURPOSE);
  return validAdminSession(v) && adminSessionLive(v, nowOf(deps)) ? v : null;
}

/** Seen now: sealed again with a fresh 5 minutes (at most every 30 seconds, and never past the 8 hours). */
async function touchAdminSession(c: any, deps: AdminDeps, s: AdminSession): Promise<void> {
  const now = nowOf(deps);
  if (now - s.seen < ADMIN_RESEAL_SECONDS * 1000) return;
  const next: AdminSession = { ...s, seen: now };
  const ttl = adminSealSeconds(next, now);
  const value = await sealValue(next, c.env.SESSION_SECRET, ADMIN_PURPOSE, ttl);
  c.header("Set-Cookie", adminCookie(value, secureOf(deps, c.req.url), ttl), { append: true });
}

/** The logo's address: changes with every upload (v), so it can be cached for good. */
function logoUrl(origin: string, school: string, b: Branding): string | null {
  return b.logo ? `${origin}/branding/logo/${school}/${b.logo.v}` : null;
}

function panelState(origin: string, s: AdminSession, st: DistrictState) {
  return {
    district: s.district,
    lastDistrict: { name: s.district, host: s.domain },
    domain: st.domain,
    branding: { name: st.branding.name, color: st.branding.color, logo: logoUrl(origin, s.school, st.branding), logoName: st.branding.logo?.name ?? "" },
  };
}

function publicLook(origin: string, school: string, st: DistrictState) {
  return { domain: st.domain, name: st.branding.name, color: st.branding.color, logo: logoUrl(origin, school, st.branding) };
}

export function adminRoutes(deps: AdminDeps) {
  const r = new Hono<{ Bindings: any; Variables: { admin: AdminSession; store: AdminStoreApi } }>();

  r.get("/auth/schoology/admin-start", (c) => adminStart(c, deps));

  // ---- the panel: an admin session, and changes only from the panel's own page ----
  r.use("/admin/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const store = deps.store(c.env, c.req.url);
    if (!store) return c.json({ error: "not_configured" }, 503);
    const s = await adminSession(c, deps);
    if (!s) {
      // an idle or expired cookie is wiped, so the browser stops sending it
      if (readCookie(c.req.header("Cookie") ?? null, adminCookieName(secureOf(deps, c.req.url)))) c.header("Set-Cookie", clearAdminCookie(secureOf(deps, c.req.url)));
      return c.json({ error: "not_authenticated" }, 401);
    }
    if (c.req.method !== "GET" && c.req.header("Origin") !== adminOrigin(deps, c.req.url)) return c.json({ error: "bad_origin" }, 403);
    if (!(c.req.method === "DELETE" && c.req.path === "/admin/session")) await touchAdminSession(c, deps, s);
    c.set("admin", s);
    c.set("store", store);
    await next();
  });

  const origin = (c: any) => new URL(c.req.url).origin;

  // the open panel checks in every minute; a closed tab stops, and the session ends 5 minutes later
  r.get("/admin/alive", (c) => c.body(null, 204));

  r.get("/admin/me", async (c) => {
    const s = c.get("admin");
    return c.json(panelState(origin(c), s, await c.get("store").state(s.school)));
  });

  r.put("/admin/branding", async (c) => {
    const len = Number(c.req.header("Content-Length") ?? "0");
    if (len > MAX_BODY) return c.json({ error: "logo_too_big" }, 413);
    // read with a limit: a body sent without Content-Length (chunked) is cut off too, not read whole first
    const text = await readLimited(c.req.raw, MAX_BODY);
    if (text === null) return c.json({ error: "logo_too_big" }, 413);
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { body = null; }
    const patch = brandingPatchFrom(body);
    if (typeof patch === "string") return c.json({ error: patch }, 400);
    const s = c.get("admin");
    const st = await c.get("store").setBranding(s.school, patch);
    console.log(JSON.stringify({ event: "admin_branding", fields: Object.keys(patch) }));
    return c.json(panelState(origin(c), s, st));
  });

  r.get("/admin/subdomain/check", async (c) => {
    return c.json(await c.get("store").check(c.get("admin").school, c.req.query("name") ?? ""));
  });

  r.put("/admin/subdomain", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { name?: unknown } | null;
    const s = c.get("admin"), store = c.get("store");
    const res = await store.claim(s.school, typeof body?.name === "string" ? body.name : "");
    if (!res.ok) return c.json({ error: res.error }, res.error === "taken" ? 409 : 400);
    console.log(JSON.stringify({ event: "admin_subdomain_claimed" }));
    return c.json(panelState(origin(c), s, await store.state(s.school)));
  });

  r.delete("/admin/subdomain", async (c) => {
    const s = c.get("admin"), store = c.get("store");
    await store.release(s.school);
    console.log(JSON.stringify({ event: "admin_subdomain_released" }));
    return c.json(panelState(origin(c), s, await store.state(s.school)));
  });

  r.delete("/admin/session", (c) => {
    c.header("Set-Cookie", clearAdminCookie(secureOf(deps, c.req.url)));
    return c.json({ ok: true });
  });

  // ---- what students' app reads: public, and only while the district has a sub-domain ----
  r.get("/branding/site/:name", async (c) => {
    const store = deps.store(c.env, c.req.url);
    if (!store) return c.json({ error: "not_configured" }, 503);
    const school = await store.schoolOf(c.req.param("name"));
    c.header("Cache-Control", "public, max-age=60");
    if (!school) return c.json({ error: "not_found" }, 404);
    return c.json(publicLook(origin(c), school, await store.state(school)));
  });

  r.get("/branding/mine", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const store = deps.store(c.env, c.req.url);
    if (!store) return c.json({ error: "not_configured" }, 503);
    const session = await deps.studentSession(c);
    if (!session) return c.json({ error: "not_authenticated" }, 401);
    if (!session.key || !session.secret) { setHome(c, deps, null); return c.json({ look: null }); } // demo / Google sessions: no Schoology school
    let school = "";
    try {
      const me = (await (deps.schoology?.get ? deps.schoology.get<SchoologyUser>("/users/me", session) : getMe(session))) as SchoologyUser & { school_id?: unknown };
      school = String(me.school_id ?? "");
    } catch {
      return c.json({ look: null });
    }
    if (!/^\d{1,20}$/.test(school)) { setHome(c, deps, null); return c.json({ look: null }); }
    const st = await store.state(school);
    setHome(c, deps, st.domain || null);
    return c.json({ look: st.domain ? publicLook(origin(c), school, st) : null });
  });

  r.get("/branding/logo/:school/:v", async (c) => {
    const store = deps.store(c.env, c.req.url);
    if (!store) return c.json({ error: "not_configured" }, 503);
    const school = c.req.param("school");
    if (!/^\d{1,20}$/.test(school)) return c.json({ error: "not_found" }, 404);
    // public only while the district has a sub-domain; before that, only its own admin (the panel) can see it
    const [logo, st] = await Promise.all([store.logo(school), store.state(school)]);
    if (!logo || String(logo.v) !== c.req.param("v")) return c.json({ error: "not_found" }, 404);
    let mine = false;
    if (!st.domain) {
      const s = await adminSession(c, deps);
      mine = !!s && s.school === school;
      if (!mine) return c.json({ error: "not_found" }, 404);
    }
    return new Response(logo.bytes, {
      headers: {
        "Content-Type": logo.type,
        "Cache-Control": mine ? "private, max-age=31536000, immutable" : "public, max-age=31536000, immutable",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  return r;
}
