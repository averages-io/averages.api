// The admin check page (src/adminCheck.ts): shows what Schoology says about whoever opened it, and signs nobody in.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/adminCheck.test.ts
import { readFileSync } from "node:fs";
import worker from "../src/index.ts";
import { askAboutRole, checkPage, shorten } from "../src/adminCheck.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { LAUNCH_COOKIE, readLaunch } from "../src/schoologyLaunch.ts";
import { OAUTH_COOKIE } from "../src/schoologySignin.ts";
import { SESSION_COOKIE } from "../src/session.ts";

let passed = 0, failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); } else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
const N: Record<string, string> = JSON.parse(readFileSync(new URL("./launchNotes.json", import.meta.url), "utf8"));
const NOW = Date.parse("2026-12-24T18:02:00Z"), KEY = "KEY40";
Date.now = () => NOW;

let me: Record<string, unknown> = { uid: 4001, name_display: "Sam Rivera", role_id: 9001234, school_id: 5551234, building_id: 5561234 };
let role: Record<string, unknown> = { id: 9001234, title: "System <Admin>", faculty: 1, role_type: 1 };
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
  if (url.pathname === "/v1/oauth/request_token") return new Response("oauth_token=REQ1&oauth_token_secret=S1");
  if (url.pathname === "/v1/oauth/access_token") return new Response("oauth_token=ACC1&oauth_token_secret=S2");
  if (url.pathname === "/v1/users/me") return Response.json(me);
  if (url.pathname === "/v1/roles/9001234") return Response.json(role);
  return new Response("{}", { status: 403 });
}) as typeof fetch;
const logged: string[] = [];
const log = console.log;
const BASE: any = { SESSION_SECRET: "admin-check-secret", SCHOOLOGY_CONSUMER_KEY: KEY, SCHOOLOGY_CONSUMER_SECRET: "s", SCHOOLOGY_SAML_CERT: `-----BEGIN CERTIFICATE-----\n${N.cert}\n-----END CERTIFICATE-----`, ADMIN_CHECK: "1" };
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const go = async (path: string, o: { cookie?: string; env?: any; body?: string } = {}) => {
  resetRateLimits();
  console.log = (...a: unknown[]) => { logged.push(a.join(" ")); };
  try { return await worker.fetch(new Request("https://api.averages.io" + path, { method: o.body ? "POST" : "GET", redirect: "manual", ...(o.body ? { body: o.body, headers: { "Content-Type": "application/x-www-form-urlencoded", ...(o.cookie ? { Cookie: o.cookie } : {}) } } : { headers: o.cookie ? { Cookie: o.cookie } : {} }) }), { ...BASE, ...o.env }, CTX); } finally { console.log = log; }
};
const cookieOf = (r: Response, name: string) => { const c = r.headers.getSetCookie().find((x) => x.startsWith(name + "=")); return c ? c.split(";")[0] : ""; };
const note = `SAMLResponse=${encodeURIComponent(N.both)}`;

console.log("the note");
const plain: any = await readLaunch(N.both, { consumerKey: KEY, certs: [N.cert], now: NOW });
const every: any = await readLaunch(N.both, { consumerKey: KEY, certs: [N.cert], now: NOW, everything: true });
check("read as before unless everything is asked for", plain, { uid: "4001", domain: "lincolnusd.schoology.com" });
check("everything: the same student and school, and each thing it says", [every.uid, every.domain, every.x.some((p: string[]) => p[0] === "uid" && p[1] === "4001"), every.x.some((p: string[]) => p[0] === "domain")], ["4001", "lincolnusd.schoology.com", true, true]);

console.log("\nthe page");
let r = await go("/auth/schoology/launch", { body: note });
const launch = cookieOf(r, LAUNCH_COOKIE);
r = await go("/auth/schoology/check", { cookie: launch });
let html = await r.text();
check("shows what the note says", [r.status, html.includes("signed note says"), html.includes("<th>uid</th><td>4001</td>")], [200, true, true]);
check("never kept, never framed, no script can run", [r.headers.get("Cache-Control"), /default-src 'none'.*frame-ancestors 'none'/.test(r.headers.get("Content-Security-Policy") ?? ""), /<script/i.test(html)], ["private, no-store", true, false]);
r = await go("/auth/schoology/check");
check("without opening it from Schoology: says how, shows nothing", [r.status, (await r.text()).includes("from inside Schoology first")], [200, true]);
r = await go("/auth/schoology/check", { cookie: launch.slice(0, -6) + "AAAAAA" });
check("a cookie someone changed counts for nothing", (await r.text()).includes("from inside Schoology first"), true);
r = await go("/auth/schoology/launched", { cookie: launch });
check("the sign-in page still gets only who and which school", await r.json(), { launch: { uid: "4001", domain: "lincolnusd.schoology.com" } });

console.log("\nafter Approve");
r = await go("/auth/schoology/check/ask", { cookie: launch });
const pending = cookieOf(r, OAUTH_COOKIE);
check("goes to the school's own Approve page", new URL(r.headers.get("Location")!).host, "lincolnusd.schoology.com");
r = await go("/auth/schoology/callback?oauth_token=REQ1", { cookie: `${pending}; ${launch}` });
html = await r.text();
check("shows the role", [r.status, html.includes("System &#60;Admin&#62;"), html.includes("<Admin>"), html.includes("refused (403)")], [200, true, false, true]);
check("nobody is signed in by it", cookieOf(r, SESSION_COOKIE), "");
check("long ids are shortened", [html.includes("9001234"), html.includes("…234 (7 digits)")], [false, true]);
me = { ...me, uid: 4002 };
r = await go("/auth/schoology/callback?oauth_token=REQ1", { cookie: `${pending}; ${launch}` });
check("someone else approving: refused", [r.status, r.headers.get("Location")?.includes("launch_other_account")], [302, true]);
me = { ...me, uid: 4001 };

console.log("\nswitched off");
r = await go("/auth/schoology/check", { cookie: launch, env: { ADMIN_CHECK: "" } });
const r2 = await go("/auth/schoology/check/ask", { cookie: launch, env: { ADMIN_CHECK: "0" } });
const r3 = await go("/auth/schoology/callback?oauth_token=REQ1", { cookie: `${pending}; ${launch}`, env: { ADMIN_CHECK: "" } });
check("none of it is there", [r.status, r2.status, r3.headers.get("Location")?.includes("feature_off"), cookieOf(r3, SESSION_COOKIE)], [404, 404, true, ""]);

console.log("\nthe normal way in is untouched");
r = await go("/auth/schoology/continue?under13=0", { cookie: launch });
const normal = cookieOf(r, OAUTH_COOKIE);
r = await go("/auth/schoology/callback?oauth_token=REQ1", { cookie: `${normal}; ${launch}` });
check("a faculty role still can't sign in", [r.headers.get("Location")?.includes("teacher_account"), cookieOf(r, SESSION_COOKIE)], [true, ""]);
role = { ...role, title: "Student", faculty: 0 };
r = await go("/auth/schoology/callback?oauth_token=REQ1", { cookie: `${normal}; ${launch}` });
check("a student still signs in", [r.headers.get("Location")?.includes("signin=schoology"), cookieOf(r, SESSION_COOKIE).length > 50], [true, true]);

console.log("\nsmall things");
check("shorten", [shorten("1"), shorten("12345"), shorten("123456"), shorten(""), shorten("Lincoln High")], ["1", "12345", "…456 (6 digits)", "(empty)", "Lincoln High"]);
check("a field about admins the docs leave out is shown", (await askAboutRole({ is_admin: 1, role_id: "x" }, async () => ({}))).find((x) => x[0] === "Other fields about roles"), ["Other fields about roles", "is_admin = 1"]);
check("text from Schoology can't become part of the page", (await checkPage({ note: [["<img src=x>", "\"><script>"]] }).text()).match(/<img|<script/g), null);
check("nothing it read was logged", logged.filter((l) => /4001|9001234|Rivera|lincolnusd|Admin>/.test(l)), []);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
