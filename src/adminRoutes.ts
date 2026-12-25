// /admin on the API: what app.averages.io/admin reads and changes. Every route checks the admin sign-in itself
// (src/adminSession.ts); a student's session is never looked at here, so having one gets nobody anywhere.

import { Hono } from "hono";
import { ADMIN_COOKIE, ADMIN_MAX_S, ADMIN_PURPOSE, ADMIN_TTL_S, LEAVING_S, TAB_HEADER, adminCookie, clearAdminCookie, tabHash, validAdmin, type AdminSession } from "./adminSession.ts";
import { ADMIN_SWITCHES, isSwitch, noteRules, schoolRulesStore, type SchoolRecord } from "./schoolRules.ts";
import { openValue, readCookie, sealValue } from "./session.ts";
import { sameToken } from "./schoologySignin.ts";

export interface AdminDeps {
  /** A Response for a request from another site, else null. */
  fromOurApp: (c: any) => Response | null;
  allowedOrigin: (c: any, origin: string) => boolean;
  panelOn: (env: any, school: string) => boolean;
}

const nowS = () => Math.floor(Date.now() / 1000);

/** The admin signed in with this cookie and this tab's key, or null. */
export async function adminFrom(c: any, tab: string): Promise<AdminSession | null> {
  const sealed = readCookie(c.req.header("Cookie") ?? null, ADMIN_COOKIE);
  if (!sealed || !c.env.SESSION_SECRET || !/^[A-Za-z0-9_-]{43}$/.test(tab)) return null;
  const a = await openValue(sealed, c.env.SESSION_SECRET, ADMIN_PURPOSE);
  if (!validAdmin(a) || nowS() >= a.at + ADMIN_MAX_S) return null;
  return sameToken(await tabHash(tab), a.k) ? a : null;
}
async function keep(c: any, a: AdminSession, seconds: number): Promise<void> {
  const left = Math.min(seconds, a.at + ADMIN_MAX_S - nowS());
  c.header("Set-Cookie", adminCookie(await sealValue(a, c.env.SESSION_SECRET, ADMIN_PURPOSE, Math.max(1, left))), { append: true });
}

export function adminRoutes(deps: AdminDeps) {
  const app = new Hono<{ Variables: { admin: AdminSession } }>();
  const answer = (a: AdminSession, r: SchoolRecord) => ({ school: a.t, on: Object.fromEntries(ADMIN_SWITCHES.map((k) => [k, !r.off[k]])) });

  /** Signed in as an admin, in this tab, from our own app, and the panel is on for their school. Otherwise nothing. */
  const guard = async (c: any, next: () => Promise<void>) => {
    c.header("Cache-Control", "private, no-store");
    const foreign = deps.fromOurApp(c);
    if (foreign) return foreign;
    const a = await adminFrom(c, c.req.header(TAB_HEADER) ?? "");
    if (!a) return c.json({ error: "not_admin" }, 401);
    if (!deps.panelOn(c.env, a.n)) return c.json({ error: "feature_off", feature: "admin-panel" }, 503);
    if (!c.env.SCHOOL_RULES) return c.json({ error: "not_configured" }, 503);
    c.set("admin", a);
    await next();
  };

  /** The panel's switches. Also what keeps the sign-in going while the tab is open. */
  app.get("/session", guard, async (c: any) => {
    const a = c.get("admin") as AdminSession;
    try {
      const r = await schoolRulesStore(c.env, a.n, c.req.url).read();
      await keep(c, a, ADMIN_TTL_S);
      return c.json(answer(a, r));
    } catch (err) {
      console.error("admin_read_failed", err instanceof Error ? err.message : String(err));
      return c.json({ error: "unavailable" }, 503);
    }
  });

  app.put("/switches", guard, async (c: any) => {
    const a = c.get("admin") as AdminSession;
    let b: any = null;
    try { b = await c.req.json(); } catch { /* below */ }
    if (!b || typeof b !== "object" || !isSwitch(b.key) || typeof b.on !== "boolean") return c.json({ error: "invalid_body" }, 400);
    try {
      const r = await schoolRulesStore(c.env, a.n, c.req.url).set(a.n, b.key, b.on);
      noteRules(c.env, a.n, r);
      await keep(c, a, ADMIN_TTL_S);
      return c.json(answer(a, r));
    } catch (err) {
      console.error("admin_change_failed", err instanceof Error ? err.message : String(err));
      return c.json({ error: "unavailable" }, 503);
    }
  });

  /** The page is going away (a beacon, so plain text and no headers of its own): the sign-in ends in LEAVING_S unless it comes back. */
  app.post("/leaving", async (c: any) => {
    c.header("Cache-Control", "no-store");
    const origin = c.req.header("Origin") ?? "";
    if (!deps.allowedOrigin(c, origin)) return c.json({ error: "forbidden_origin" }, 403);
    const tab = (await c.req.text().catch(() => "")).slice(0, 100), a = await adminFrom(c, tab);
    if (a) await keep(c, a, LEAVING_S);
    return c.body(null, 204);
  });

  app.delete("/session", async (c: any) => {
    const foreign = deps.fromOurApp(c);
    if (foreign) return foreign;
    c.header("Cache-Control", "no-store");
    c.header("Set-Cookie", clearAdminCookie(), { append: true });
    return c.json({ ok: true });
  });

  return app;
}
