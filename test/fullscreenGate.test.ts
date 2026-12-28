// FULLSCREEN_PUBLIC: while it's "0", only testers (app.schoology.com sign-ins and API keys) get Fullscreen.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/fullscreenGate.test.ts
import worker, { fullscreenTester, fullscreenPublic } from "../src/index.ts";
import { sealSession, SESSION_COOKIE } from "../src/session.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

const SECRET = "fullscreen-gate-secret";
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const base: any = { uid: "1", exp: 0 };
check("public unless it's \"0\"", [fullscreenPublic({}), fullscreenPublic({ FULLSCREEN_PUBLIC: "1" }), fullscreenPublic({ FULLSCREEN_PUBLIC: "0" })], [true, true, false]);
check("testers", [
  fullscreenTester(null),
  fullscreenTester({ ...base, key: "k", secret: "s", token: "t", tokenSecret: "x", sd: "app.schoology.com" }),
  fullscreenTester({ ...base, key: "k", secret: "s", token: "t", tokenSecret: "x", sd: "exampleusd.schoology.com" }),
  fullscreenTester({ ...base, key: "k", secret: "s" }),
  fullscreenTester({ ...base, key: "demo", secret: "demo", uid: "__demo__" }),
  fullscreenTester({ ...base, key: "k", secret: "s", token: "t", tokenSecret: "x" }),
  fullscreenTester({ ...base, key: "k", secret: "s", token: "t", tokenSecret: "x", sd: "www.schoology.com" }),
  fullscreenTester({ ...base, key: "k", secret: "s", token: "t", tokenSecret: "x", sd: "exampleusd.schoology.com" }, { FULLSCREEN_SCHOOLS: "exampleusd.schoology.com" }),
], [false, true, false, true, false, true, true, true]);

// the Averages.io school by its Schoology school id (2026-12-19): many schools sign in at app.schoology.com
{
  const ids = { UNLIMITED_ASK_SCHOOLS: "7001,7002" };
  const tok = { ...base, key: "k", secret: "s", token: "t", tokenSecret: "x", sd: "app.schoology.com" };
  check("ids set: a student Schoology places in the school (school or building id) counts", [fullscreenTester({ ...tok, si: ["7001"] }, ids), fullscreenTester({ ...tok, si: ["9000", "7002"] }, ids)], [true, true]);
  check("ids set: another school signing in at app.schoology.com doesn't", fullscreenTester({ ...tok, si: ["8123"] }, ids), false);
  check("ids set: a session from before the ids were kept uses the address (until it runs out)", [fullscreenTester(tok, ids), fullscreenTester({ ...tok, sd: "exampleusd.schoology.com" }, ids)], [true, false]);
  check("AVERAGES_SCHOOL_IDS wins over UNLIMITED_ASK_SCHOOLS", fullscreenTester({ ...tok, si: ["7001"] }, { ...ids, AVERAGES_SCHOOL_IDS: "5555" }), false);
  check("no ids set: the address, as before", fullscreenTester({ ...tok, si: ["8123"] }, {}), true);
  check("demo never", fullscreenTester({ ...base, key: "demo", secret: "demo", uid: "__demo__", si: ["7001"] } as any, ids), false);
}

async function features(env: any, session?: any) {
  const headers = new Headers({ Origin: "https://app.averages.io" });
  if (session) headers.set("Cookie", `${SESSION_COOKIE}=${await sealSession(session, SECRET)}`);
  const res = await worker.fetch(new Request("https://api.averages.io/config/features", { headers }), env, CTX);
  return { on: (await res.json() as any).features.fullscreen, cache: res.headers.get("Cache-Control") };
}
const ON = { SESSION_SECRET: SECRET, FEATURES_ON: "fullscreen", FULLSCREEN_PUBLIC: "0" };
const env0 = { ...ON };
const r1 = await features(env0);
const r2 = await features(env0, { key: "k", secret: "s", token: "t", tokenSecret: "x", uid: "5", sd: "exampleusd.schoology.com" });
const r3 = await features(env0, { key: "k", secret: "s", token: "t", tokenSecret: "x", uid: "6", sd: "app.schoology.com" });
const r4 = await features({ ...ON, FULLSCREEN_PUBLIC: "1" });
console.log("  (switch reads as", JSON.stringify([r1, r4]), ")");
if (r4.on) {
  check("signed out: no Fullscreen while it's testers only", [r1.on, r1.cache], [false, "private, no-store"]);
  check("another school: no", r2.on, false);
  check("the sandbox school: yes", r3.on, true);
  check("public: everyone, cached (in this browser only while server-translate is per school)", [r4.on, r4.cache], [true, "private, max-age=30"]);
} else console.log("  SKIP  route checks: the fullscreen switch couldn't be turned on here");

// server-translate: off = the Averages.io school only (same list as Fullscreen testers), on = everyone.
async function tr(env: any, session?: any) {
  const headers = new Headers({ Origin: "https://app.averages.io" });
  if (session) headers.set("Cookie", `${SESSION_COOKIE}=${await sealSession(session, SECRET)}`);
  const res = await worker.fetch(new Request("https://api.averages.io/config/features", { headers }), env, CTX);
  return { on: (await res.json() as any).features["server-translate"], cache: res.headers.get("Cache-Control"), vary: res.headers.get("Vary") };
}
const PUB = { SESSION_SECRET: SECRET };
const school = (uid: string, sd: string) => ({ key: "k", secret: "s", token: "t", tokenSecret: "x", uid, sd });
const t1 = await tr(PUB), t2 = await tr(PUB, school("7", "exampleusd.schoology.com")), t3 = await tr(PUB, school("8", "app.schoology.com"));
check("server-translate off: signed out no, another school no, the Averages.io school yes", [t1.on, t2.on, t3.on], [false, false, true]);
check("server-translate off: answer kept per browser", [t3.cache, /Cookie/.test(t3.vary ?? "")], ["private, max-age=30", true]);
const t4 = await tr({ ...PUB, FEATURES_ON: "server-translate" }, school("9", "exampleusd.schoology.com"));
console.log("  (server-translate on reads as", JSON.stringify(t4), ")");
if (t4.on) check("server-translate on (ai-search still off): every school, still per browser", [t4.on, t4.cache], [true, "private, max-age=30"]);
// ai-search: the same rule
async function ai(env: any, session?: any) {
  const headers = new Headers({ Origin: "https://app.averages.io" });
  if (session) headers.set("Cookie", `${SESSION_COOKIE}=${await sealSession(session, SECRET)}`);
  const res = await worker.fetch(new Request("https://api.averages.io/config/features", { headers }), env, CTX);
  return { on: (await res.json() as any).features["ai-search"], cache: res.headers.get("Cache-Control") };
}
const a1 = await ai(PUB, school("10", "exampleusd.schoology.com")), a2 = await ai(PUB, school("11", "app.schoology.com"));
check("ai-search off: another school no, the Averages.io school yes", [a1.on, a2.on], [false, true]);
const a3 = await ai({ ...PUB, FEATURES_ON: "server-translate,ai-search,ai-ask,windowed-themes,webmcp,blueprints" }, school("12", "exampleusd.schoology.com"));
console.log("  (all three on reads as", JSON.stringify(a3), ")");
if (a3.on) check("all three on: every school, cached publicly", [a3.on, a3.cache], [true, "public, max-age=30"]);
const a4 = await ai({ ...PUB, FEATURES_ON: "server-translate,ai-search" }, school("13", "exampleusd.schoology.com"));
check("Windowed themes, Ask A.I. and WebMCP still off: still per browser", a4.cache, "private, max-age=30");
// windowed-themes: the same rule
async function wt(env: any, session?: any) {
  const headers = new Headers({ Origin: "https://app.averages.io" });
  if (session) headers.set("Cookie", `${SESSION_COOKIE}=${await sealSession(session, SECRET)}`);
  const res = await worker.fetch(new Request("https://api.averages.io/config/features", { headers }), env, CTX);
  return (await res.json() as any).features["windowed-themes"];
}
check("windowed-themes: on for every school by default (2026-12-15)", [await wt(PUB, school("14", "exampleusd.schoology.com")), await wt(PUB, school("15", "app.schoology.com"))], [true, true]);
check("windowed-themes off: off for everyone, the Averages.io school too", [await wt({ ...PUB, FEATURES_OFF: "windowed-themes" }, school("16", "exampleusd.schoology.com")), await wt({ ...PUB, FEATURES_OFF: "windowed-themes" }, school("17", "app.schoology.com"))], [false, false]);

// through /config/features: the Averages.io school by id while ai-ask is off
{
  const env = { ...PUB, UNLIMITED_ASK_SCHOOLS: "7001" };
  const mine = await ai(env, { ...school("20", "app.schoology.com"), si: ["7001"] }), other = await ai(env, { ...school("21", "app.schoology.com"), si: ["8123"] });
  check("ai-ask off, ids set: our school yes, another app.schoology.com school no", [mine.on, other.on], [true, false]);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
