// The Admin Panel: System Admin sign-in, branding, sub-domains, and what students' app reads, against a fake Schoology.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/admin.test.ts
import worker from "../src/index.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { readCookie } from "../src/session.ts";
import { ADMIN_COOKIE, ADMIN_OAUTH_COOKIE, HOLD_MS, brandingPatchFrom, isSystemAdminRole, subdomainError } from "../src/admin.ts";
import { AdminDirectory } from "../src/adminStore.ts";
import { isHarmfulName } from "../src/wordFilter.ts";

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
{
  const ok = ["lincoln", "class", "essex", "bonner", "milford", "lynchburg", "scunthorpe", "canal", "method", "killeen", "butte", "crisis", "niigata", "fukuoka", "shoes", "therapist", "grapevine", "assess", "Lincoln.hs", "heilbronn", "hancock", "dickinson", "peacock", "skyscraper", "cassville", "sussex", "hellertown", "titusville"];
  const bad = ["fuck", "lincoln-fuck", "fuuuck", "sh1t", "ass", "sex-ed", "kkk", "xxx", "n1gger", "69", "Lincoln.69", "asss", "sexxx", "hitler-hs"];
  check("word filter: real places and words pass", ok.filter(isHarmfulName), []);
  check("word filter: harmful ones caught", bad.filter((n) => !isHarmfulName(n)), []);
}
check("harmful sub-domains and display names refused", [subdomainError("lincoln-fuck"), subdomainError("sex-ed"), brandingPatchFrom({ name: "Sh1t.hs" }), subdomainError("essex"), subdomainError("milford")], ["unavailable", "unavailable", "not_allowed", null, null]);
check("look-alike admin titles don't count", ["Administrative Assistant", "Admin Aide", "Course Admin", "System Administrator", "admin"].map((title) => isSystemAdminRole({ title, faculty: 1, role_type: 1 })), [false, false, false, true, true]);
{
  // a PNG header claiming 50000 x 50000 pixels
  const huge = Uint8Array.from(atob(PNG.split(",")[1]), (ch) => ch.charCodeAt(0));
  huge.set([0, 0, 0xc3, 0x50, 0, 0, 0xc3, 0x50], 16);
  check("logo: too many pixels refused", brandingPatchFrom({ logo: "data:image/png;base64," + btoa(String.fromCharCode(...huge)) }), "logo_too_big");
}
{
  // one district renaming over and over keeps only its last old name on hold
  const m2 = new Map<string, unknown>();
  const st2 = { get: async (k: string) => m2.get(k), put: async (k: string, v: unknown) => { m2.set(k, v); }, delete: async (k: string) => m2.delete(k) };
  const sq = new AdminDirectory(st2 as any, () => 1);
  for (const n of ["aaa", "bbb", "ccc", "ddd"]) await sq.claim("1", n);
  check("one hold per district", [await sq.check("2", "aaa"), await sq.check("2", "bbb"), await sq.check("2", "ccc")].map((r) => r.ok), [true, true, false]);
}

/* ── Sign-in ───────────────────────────────────────────────────────────── */
console.log("\nsign-in");
{
  const s = await signIn();
  check("start goes to the district's own Schoology", (s.start.headers.get("Location") ?? "").startsWith("https://lincolnusd.schoology.com/oauth/authorize?oauth_token=REQ"), true);
  check("callback is the app's page, same as students", decodeURIComponent(s.start.headers.get("Location") ?? "").includes("oauth_callback=https://app.averages.io/auth/schoology/callback"), true);
  check("a System Admin lands on the panel", s.to, `${PANEL}/app`);
  check("admin cookie is __Host-, HttpOnly", setCookies(s.back).some((c) => c.startsWith(`${ADMIN_COOKIE}=`) && c.includes("HttpOnly") && c.includes("Secure")), true);
  check("no student session is made", setCookies(s.back).some((c) => c.startsWith("__Host-averages_session=") && !c.startsWith("__Host-averages_session=;")), false);

  role = { id: 900, title: "Teacher", faculty: 1, role_type: 1 };
  const t = await signIn();
  check("a teacher is turned away", [t.to, t.cookie], [`${PANEL}/?signin_error=not_admin`, ""]);
  role = { id: 900, title: "System Admin", faculty: 1, role_type: 1 };

  const bad = await call("/auth/schoology/admin-start?domain=evil.example");
  check("unknown school refused", bad.headers.get("Location"), `${PANEL}/?signin_error=unknown_school`);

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
  check("no sub-domain yet: the logo isn't public", r.status, 404);
  r = await call(`/branding/logo/4400/${now}`, { cookie });
  check("its own admin sees it, cached privately", [r.status, r.headers.get("Content-Type"), r.headers.get("Cache-Control")?.startsWith("private"), (await r.arrayBuffer()).byteLength > 50], [200, "image/png", true, true]);
  r = await call(`/branding/logo/4400/${now - 1}`, { cookie });
  check("an old logo address is gone", r.status, 404);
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

/* ── Closed tab: the session ends 5 minutes after the panel stops checking in ── */
console.log("\nclosed tab");
{
  const realNow = Date.now;
  let shift = 0;
  Date.now = () => realNow() + shift;
  try {
    const s = await signIn();
    check("cookie lasts 5 minutes, not 8 hours", setCookies(s.back).some((c) => c.startsWith(`${ADMIN_COOKIE}=`) && c.includes("Max-Age=300")), true);
    shift = 4 * 60_000;
    let r = await call("/admin/alive", { cookie: s.cookie });
    check("checking in within 5 minutes works", r.status, 204);
    const fresh = cookieValue(r, ADMIN_COOKIE);
    check("checking in renews the cookie", !!fresh && fresh !== s.cookie.split("=")[1], true);
    shift = 8 * 60_000;
    r = await call("/admin/me", { cookie: `${ADMIN_COOKIE}=${fresh}` });
    check("renewed cookie still good 4 minutes later", r.status, 200);
    r = await call("/admin/me", { cookie: s.cookie });
    check("the old one, unseen for 8 minutes, is refused and wiped", [r.status, setCookies(r).some((c) => c.startsWith(`${ADMIN_COOKIE}=;`))], [401, true]);
    // checking in forever still stops at 8 hours
    let c = `${ADMIN_COOKIE}=${fresh}`, lastOk = 0;
    for (let m = 8; m <= 8 * 60 + 4; m += 4) {
      shift = m * 60_000;
      const a = await call("/admin/alive", { cookie: c });
      if (a.status !== 204) break;
      lastOk = m;
      c = `${ADMIN_COOKIE}=${cookieValue(a, ADMIN_COOKIE) ?? c.slice(ADMIN_COOKIE.length + 1)}`;
    }
    r = await call("/admin/alive", { cookie: c });
    check("checking in keeps it going for the 8 hours", lastOk, 476);
    check("never past 8 hours", r.status, 401);
  } finally {
    Date.now = realNow;
  }
}


/* ── What admin.averages.io may read ── */
console.log("\nadmin origin");
{
  const acao = async (path: string) => (await call(path, { origin: PANEL })).headers.get("Access-Control-Allow-Origin");
  check("the panel reads its own routes", await acao("/admin/me"), PANEL);
  check("and the school list", await acao("/config/schools?lms=schoology"), PANEL);
  check("but not students' data", await acao("/data/grades"), "https://app.averages.io");
}

/* ── Students: sent to their district's own address ── */
console.log("\nstudent home");
{
  role = { id: 900, title: "Student", faculty: 0, role_type: 1 };
  token++;
  const start = await call(`/auth/schoology/start?domain=lincolnusd.schoology.com`);
  const pending = cookieValue(start, "averages_sgy_oauth");
  const back = await call(`/auth/schoology/callback?oauth_token=REQ${token}`, { cookie: `averages_sgy_oauth=${pending}` });
  const home = setCookies(back).find((c) => c.startsWith("averages_home="));
  check("student sign-in lands on the app", (back.headers.get("Location") ?? "").startsWith("https://app.averages.io/"), true);
  check("and gets their district's address as the home hint", home?.split(";")[0], "averages_home=lincolnusd");
  check("home hint is for all of averages.io", !!home?.includes("Domain=.averages.io"), true);
  const student = `__Host-averages_session=${cookieValue(back, "__Host-averages_session")}`;
  let r = await call("/branding/mine", { cookie: student });
  check("/branding/mine renews the hint", [r.status, setCookies(r).find((c) => c.startsWith("averages_home="))?.split(";")[0]], [200, "averages_home=lincolnusd"]);
  const acao = async (origin: string) => (await call("/branding/mine", { cookie: student, origin })).headers.get("Access-Control-Allow-Origin");
  check("the district's claimed address is let in", await acao("https://lincolnusd.averages.io"), "https://lincolnusd.averages.io");
  check("an unclaimed one isn't", await acao("https://nobody.averages.io"), "https://app.averages.io");
  role = { id: 900, title: "System Admin", faculty: 1, role_type: 1 };
  r = await call("/admin/subdomain", { cookie: (await signIn()).cookie, method: "DELETE", origin: PANEL });
  r = await call("/branding/mine", { cookie: student });
  check("district reverts: the hint is cleared", setCookies(r).some((c) => c.startsWith("averages_home=;") && c.includes("Max-Age=0")), true);
  role = { id: 900, title: "System Admin", faculty: 1, role_type: 1 };
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
