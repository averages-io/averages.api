// The Admin Panel: System Admin sign-in, branding, sub-domains, and what students' app reads, against a fake Schoology.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/admin.test.ts
import worker from "../src/index.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { readCookie } from "../src/session.ts";
import { ADMIN_COOKIE, ADMIN_OAUTH_COOKIE, HOLD_MS, brandingPatchFrom, isSystemAdminRole, subdomainError } from "../src/admin.ts";
import { AdminDirectory } from "../src/adminStore.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

/* ── Fake Schoology ─────────────────────────────────────────────────────── */
let me: Record<string, unknown> = { uid: 77, name_display: "Pat Admin", role_id: 900, school_id: 4400 };
let role: Record<string, unknown> = { id: 900, title: "System Admin", faculty: 1, role_type: 1 };
let token = 1;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
  if (url.hostname !== "api.schoology.com") throw new Error(`unexpected call: ${url}`);
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json" } });
  if (url.pathname === "/v1/oauth/request_token") return new Response(`oauth_token=REQ${token}&oauth_token_secret=REQSECRET`, { status: 200 });
  if (url.pathname === "/v1/oauth/access_token") return new Response("oauth_token=ACC&oauth_token_secret=ACCSECRET", { status: 200 });
  if (url.pathname === "/v1/users/me") return json(me);
  if (url.pathname === "/v1/roles/900") return json(role);
  if (url.pathname === "/v1/schools/4400") return json({ id: 4400, title: "Lincoln Unified School District" });
  return new Response("{}", { status: 404 });
}) as typeof fetch;

/* ── Fake Durable Object: one AdminDirectory over a Map, with a clock we move ── */
let now = 1_800_000_000_000;
const map = new Map<string, unknown>();
const storage = {
  async get(k: string) { return map.get(k) as any; },
  async put(k: string, v: unknown) { map.set(k, v); },
  async delete(k: string) { return map.delete(k); },
};
const dir = new AdminDirectory(storage, () => now);
const ns: any = { jurisdiction() { return ns; }, idFromName(n: string) { return n; }, get() { return dir; } };

const ENV: any = { SESSION_SECRET: "admin-test-secret", SCHOOLOGY_CONSUMER_KEY: "ck", SCHOOLOGY_CONSUMER_SECRET: "cs", ADMIN: ns };
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const API = "https://api.averages.io";
const PANEL = "https://admin.averages.io";

async function call(path: string, opts: { cookie?: string; method?: string; body?: unknown; origin?: string } = {}) {
  resetRateLimits();
  const headers = new Headers();
  if (opts.cookie) headers.set("Cookie", opts.cookie);
  if (opts.origin) headers.set("Origin", opts.origin);
  if (opts.body !== undefined) headers.set("Content-Type", "application/json");
  return worker.fetch(new Request(API + path, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: "manual" }), ENV, CTX);
}
const setCookies = (res: Response): string[] => (res.headers as any).getSetCookie?.() ?? [];
function cookieValue(res: Response, name: string): string | null {
  for (const c of setCookies(res)) { const v = readCookie(c.split(";")[0], name); if (v !== null && v !== "") return v; }
  return null;
}

/** A whole sign-in; returns the admin cookie ("" if none) and where it landed. */
async function signIn(domain = "lincolnusd.schoology.com") {
  token++;
  const start = await call(`/auth/schoology/admin-start?domain=${domain}`);
  const pending = cookieValue(start, ADMIN_OAUTH_COOKIE);
  const back = await call(`/auth/schoology/callback?oauth_token=REQ${token}`, { cookie: `${ADMIN_OAUTH_COOKIE}=${pending}` });
  const admin = cookieValue(back, ADMIN_COOKIE);
  return { start, back, cookie: admin ? `${ADMIN_COOKIE}=${admin}` : "", to: back.headers.get("Location") ?? "" };
}

/* ── Helpers ───────────────────────────────────────────────────────────── */
console.log("helpers");
check("system admin role", isSystemAdminRole({ title: "System Admin", faculty: 1, role_type: 1 }), true);
check("renamed district admin role counts", isSystemAdminRole({ title: "District Administrator", faculty: "1", role_type: "1" }), true);
check("teacher, building admin, student, nothing are turned away",
  [isSystemAdminRole({ title: "Teacher", faculty: 1, role_type: 1 }), isSystemAdminRole({ title: "School Admin", faculty: 1, role_type: 2 }), isSystemAdminRole({ title: "Admin", faculty: 0 }), isSystemAdminRole(null)],
  [false, false, false, false]);
check("sub-domain rules", ["lincoln", "ab", "-abc", "a--b", "Abc", "api", "mygoogle", "x".repeat(31)].map(subdomainError),
  [null, "short", "hyphen_edge", "double_hyphen", "characters", "unavailable", "unavailable", "long"]);
check("branding patch: name and color", brandingPatchFrom({ name: "Lincoln.hs", color: "#2f7bd1" }), { name: "Lincoln.hs", color: "#2F7BD1" });
check("branding patch: resets", brandingPatchFrom({ name: null, color: "", logo: null }), { name: null, color: null, logo: null });
check("branding patch: refused", [brandingPatchFrom({ name: "has space" }), brandingPatchFrom({ color: "red" }), brandingPatchFrom({}), brandingPatchFrom({ logo: "data:image/svg+xml;base64,PHN2Zz4=" })],
  ["bad_name", "bad_color", "bad_request", "bad_logo"]);
// a PNG that says it's a JPEG is refused: the file's own bytes decide
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
check("logo: real PNG accepted", (brandingPatchFrom({ logo: PNG, logoName: "crest.png" }) as any).logo?.type, "image/png");
check("logo: wrong claimed type refused", brandingPatchFrom({ logo: PNG.replace("image/png", "image/jpeg") }), "bad_logo");

/* ── Sign-in ───────────────────────────────────────────────────────────── */
console.log("\nsign-in");
{
  const s = await signIn();
  check("start goes to the district's own Schoology", (s.start.headers.get("Location") ?? "").startsWith("https://lincolnusd.schoology.com/oauth/authorize?oauth_token=REQ"), true);
  check("callback is the app's page, same as students", decodeURIComponent(s.start.headers.get("Location") ?? "").includes("oauth_callback=https://app.averages.io/auth/schoology/callback"), true);
  check("a System Admin lands on the panel", s.to, `${PANEL}/#branding`);
  check("admin cookie is __Host-, HttpOnly", setCookies(s.back).some((c) => c.startsWith(`${ADMIN_COOKIE}=`) && c.includes("HttpOnly") && c.includes("Secure")), true);
  check("no student session is made", setCookies(s.back).some((c) => c.startsWith("__Host-averages_session=") && !c.startsWith("__Host-averages_session=;")), false);

  role = { id: 900, title: "Teacher", faculty: 1, role_type: 1 };
  const t = await signIn();
  check("a teacher is turned away", [t.to, t.cookie], [`${PANEL}/?signin_error=not_admin#sign-in`, ""]);
  role = { id: 900, title: "System Admin", faculty: 1, role_type: 1 };

  const bad = await call("/auth/schoology/admin-start?domain=evil.example");
  check("unknown school refused", bad.headers.get("Location"), `${PANEL}/?signin_error=unknown_school#sign-in`);

  // the student sign-in is untouched: no admin cookie, so the callback goes on to the student flow
  const student = await call("/auth/schoology/callback?oauth_token=REQX");
  check("callback without an admin sign-in is the student flow", student.headers.get("Location"), "https://app.averages.io/?signin_error=expired#schoology");
}

/* ── The panel ─────────────────────────────────────────────────────────── */
console.log("\npanel");
const { cookie } = await signIn();
{
  let r = await call("/admin/me");
  check("no cookie: 401", r.status, 401);
  r = await call("/admin/me", { cookie });
  check("empty district to start", await r.json(), { district: "Lincoln Unified School District", lastDistrict: { name: "Lincoln Unified School District", host: "lincolnusd.schoology.com" }, domain: null, branding: { name: null, color: null, logo: null, logoName: "" } });

  r = await call("/admin/branding", { cookie, method: "PUT", body: { name: "Lincoln.hs" } });
  check("a change without the panel's Origin is refused", r.status, 403);
  r = await call("/admin/branding", { cookie, method: "PUT", body: { name: "Lincoln.hs", color: "#2f7bd1", logo: PNG, logoName: "crest.png" }, origin: PANEL });
  const b = (await r.json()) as any;
  check("branding saved", [b.branding.name, b.branding.color, b.branding.logoName], ["Lincoln.hs", "#2F7BD1", "crest.png"]);
  check("logo address", b.branding.logo, `${API}/branding/logo/4400/${now}`);
  r = await call(`/branding/logo/4400/${now}`);
  check("logo served as an image, cached for good", [r.status, r.headers.get("Content-Type"), r.headers.get("Cache-Control")?.includes("immutable"), (await r.arrayBuffer()).byteLength > 50], [200, "image/png", true, true]);
  r = await call("/admin/branding", { cookie, method: "PUT", body: { color: "nope" }, origin: PANEL });
  check("bad color refused", [r.status, await r.json()], [400, { error: "bad_color" }]);

  // the look isn't public until there's a sub-domain
  r = await call("/branding/site/lincoln");
  check("no sub-domain yet: 404", r.status, 404);

  r = await call("/admin/subdomain/check?name=api", { cookie });
  check("reserved name", await r.json(), { ok: false, error: "unavailable" });
  r = await call("/admin/subdomain", { cookie, method: "PUT", body: { name: "Lincoln" }, origin: PANEL });
  check("sub-domain claimed (lower-cased)", ((await r.json()) as any).domain, "lincoln");
  r = await call("/branding/site/lincoln", { origin: "https://lincoln.averages.io" });
  check("the look is public on the sub-domain", await r.json(), { domain: "lincoln", name: "Lincoln.hs", color: "#2F7BD1", logo: `${API}/branding/logo/4400/${now}` });
  check("its own address may read it (CORS)", r.headers.get("Access-Control-Allow-Origin"), "https://lincoln.averages.io");
  r = await call("/admin/me", { cookie, origin: "https://lincoln.averages.io" });
  check("a sub-domain can't read the panel (CORS)", r.headers.get("Access-Control-Allow-Origin"), "https://app.averages.io");

  // another district
  me = { ...me, uid: 78, school_id: 5500 };
  const other = await signIn("harborbay.schoology.com");
  me = { ...me, uid: 77, school_id: 4400 };
  r = await call("/admin/subdomain", { cookie: other.cookie, method: "PUT", body: { name: "lincoln" }, origin: PANEL });
  check("another district can't take it", [r.status, await r.json()], [409, { error: "taken" }]);

  r = await call("/admin/subdomain", { cookie, method: "DELETE", origin: PANEL });
  check("revert: no sub-domain", ((await r.json()) as any).domain, null);
  r = await call("/branding/site/lincoln");
  check("reverted: look no longer public", r.status, 404);
  r = await call("/admin/subdomain", { cookie: other.cookie, method: "PUT", body: { name: "lincoln" }, origin: PANEL });
  check("held 15 minutes for its district", r.status, 409);
  r = await call("/admin/subdomain", { cookie, method: "PUT", body: { name: "lincoln" }, origin: PANEL });
  check("its own district can take it back", ((await r.json()) as any).domain, "lincoln");
  r = await call("/admin/subdomain", { cookie, method: "PUT", body: { name: "lincolnusd" }, origin: PANEL });
  check("change: new name", ((await r.json()) as any).domain, "lincolnusd");
  now += HOLD_MS + 1;
  r = await call("/admin/subdomain", { cookie: other.cookie, method: "PUT", body: { name: "lincoln" }, origin: PANEL });
  check("after the hold anyone can claim the old name", ((await r.json()) as any).domain, "lincoln");

  r = await call("/admin/branding", { cookie, method: "PUT", body: { logo: null }, origin: PANEL });
  check("logo reset", ((await r.json()) as any).branding.logo, null);

  r = await call("/admin/session", { cookie, method: "DELETE", origin: PANEL });
  check("sign out clears the cookie", setCookies(r).some((c) => c.startsWith(`${ADMIN_COOKIE}=;`) && c.includes("Max-Age=0")), true);

  const off = { ...ENV, FEATURES_OFF: "admin-panel" };
  resetRateLimits();
  r = await worker.fetch(new Request(API + "/admin/me", { headers: { Cookie: cookie } }), off, CTX);
  check("switch off: feature_off", r.status, 503);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
