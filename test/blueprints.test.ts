// Blueprints' way to a student's grades (src/blueprints.ts), end to end through the Worker. Schoology is faked here.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/blueprints.test.ts
import worker, { betaStudent, schoolFeature } from "../src/index.ts";
import { adaptSchoologyGradebook } from "../src/adapt.ts";
import { categoriesFor, cleanPoints, makePass, openKey, reportedGrade, usePass, type Grant } from "../src/blueprints.ts";
import { resetRateLimits, ruleFor } from "../src/rateLimit.ts";
import { sealSession, sealValue, SESSION_COOKIE, DEMO_UID } from "../src/session.ts";
import { forgetGuards } from "../src/sessionGuard.ts";
import { forgetAllReads } from "../src/schoology.ts";

let passed = 0, failed = 0;
function check(name: string, actual: unknown, expected: unknown = true) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

const SECRET = "blueprints-test-session-secret", SCHOOL = "123456";
const API = "https://api.averages.io", APP = "https://app.averages.io", BP = "https://blueprints.averages.app";

/* ── a made-up Schoology ── */
let schoologyStatus = 200;
const calls: string[] = [];
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const at = Date.UTC(2026, 11, 10) / 1000;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const u = new URL(String(input instanceof Request ? input.url : input)), path = u.pathname.replace(/^\/v1/, "");
  if (u.hostname !== "api.schoology.com") throw new Error(`unexpected call: ${u}`);
  calls.push(path);
  if (schoologyStatus !== 200) return json({}, schoologyStatus);
  if (path === "/users/me") return json({ uid: "77", tz_name: "America/Los_Angeles" });
  if (/^\/users\/\d+\/sections$/.test(path)) return json({ section: [{ id: "11", course_title: "Algebra 2", section_title: "Period 1" }, { id: "12", course_title: "Art 1", section_title: "S1" }] });
  if (/^\/users\/\d+\/grades$/.test(path)) return json({ section: [
    { section_id: "11", final_grade: [{ period_id: "p5", grade: 88.5 }], period: [{ period_id: "p5", period_title: "Quarter 2", assignment: [
      { assignment_id: "101", grade: 40, max_points: 50, timestamp: at, category_id: "1", exception: 0 },
      { assignment_id: "102", grade: 9, max_points: 10, timestamp: at, category_id: "2", exception: 0 },
      { assignment_id: "104", grade: null, max_points: 10, timestamp: at, category_id: "2", exception: 1 }] }] },
    { section_id: "12", final_grade: [], period: [] }] });
  if (path === "/sections/11/assignments") return json({ assignment: [
    { id: "101", title: "Unit 1 <Test>", max_points: 50, grading_category: "1", due: "2026-12-09 23:59:00" }, { id: "102", title: "HW 1", max_points: 10, grading_category: "2" },
    { id: "103", title: "HW 2", max_points: 10, grading_category: "2", due: "2027-01-05 23:59:00" }, { id: "104", title: "HW 3 (excused)", max_points: 10, grading_category: "2" }] });
  if (path === "/sections/11/grading_categories") return json({ grading_category: [{ id: "2", title: "Homework", weight: 40, delta: 1, calculation_type: 1, drop_lowest: 1 }, { id: "1", title: "Tests", weight: 60, delta: 0, calculation_type: 2, drop_lowest: 0 }] });
  if (/^\/sections\/\d+\/(assignments|discussions|grading_categories)$/.test(path)) return json({});
  return json({}, 404);
}) as typeof fetch;

/* ── the Worker's stores ── */
const DB = new Map<string, Map<string, string>>();
const storeFor = (uid: string) => { let m = DB.get(uid); if (!m) DB.set(uid, (m = new Map())); return m; };
const SYNC: any = { jurisdiction: () => SYNC, idFromName: (n: string) => n, get: (uid: string) => { const m = storeFor(uid); return {
  getRecord: async (k: string) => m.get(k) ?? null, putRecord: async (k: string, v: string) => { m.set(k, v); }, deleteKey: async (k: string) => { m.delete(k); }, deleteRecord: async () => { m.clear(); },
  swapRecord: async (k: string, was: string | null, v: string) => { if ((m.get(k) ?? null) !== was) return false; m.set(k, v); return true; } }; } };
let endedAt = 0;
const SESSIONS: any = { jurisdiction: () => SESSIONS, idFromName: (n: string) => n, get: () => ({ endedAt: async () => endedAt, endAll: async (t: number) => { endedAt = t; } }) };
const ENV: any = { SESSION_SECRET: SECRET, SYNC, SESSIONS, BETA_SCHOOL: SCHOOL, SIGNIN_SCHOOLS: "powerschool.schoology.com, elsewhere.schoology.com" };
let jobs: Promise<unknown>[] = [];
const CTX: any = { waitUntil(p: Promise<unknown>) { jobs.push(p); }, passThroughOnException() {} };
const settle = async () => { const j = jobs; jobs = []; await Promise.allSettled(j); };

const who = (over: object = {}) => ({ key: "ck", secret: "cs", token: "TOKEN-OF-THE-STUDENT", tokenSecret: "TOKEN-SECRET", uid: "77", sd: "app.schoology.com", si: [SCHOOL], p: { n: "Sam Rivera", f: "Sam", em: "sam@example.com" }, ...over }) as any;
const cookieFor = async (over: object = {}) => `${SESSION_COOKIE}=${await sealSession(who(over), SECRET)}`;
const SAM = await cookieFor();
async function call(method: string, path: string, o: { cookie?: string | null; origin?: string | null; json?: unknown; key?: string; env?: object; type?: string } = {}) {
  resetRateLimits(); forgetGuards(); forgetAllReads();
  const h = new Headers();
  if (o.cookie !== null) h.set("Cookie", o.cookie ?? SAM);
  if (o.origin !== null) h.set("Origin", o.origin ?? APP);
  if (o.key) h.set("Authorization", `Bearer ${o.key}`);
  if (o.json !== undefined) h.set("Content-Type", o.type ?? "application/json");
  const res = await worker.fetch(new Request(API + path, { method, headers: h, body: o.json === undefined ? undefined : JSON.stringify(o.json) }), { ...ENV, ...o.env }, CTX) as Response;
  const text = await res.text();
  let data: any; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text, res };
}
const allow = () => call("PUT", "/blueprints/access", { json: {} });
const pass = async (json: unknown = {}) => (await call("POST", "/blueprints/pass", { json })).data.pass as string;
const open = (p: unknown, o: object = {}) => call("POST", "/blueprints/open", { cookie: null, origin: BP, json: { pass: p }, ...o });
const grades = (key: string, o: object = {}) => call("GET", "/blueprints/grades", { cookie: null, origin: BP, key, ...o });

console.log("who gets it while the switch is off: the school's id, never the address");
check("a student of the school", betaStudent(who(), ENV));
check("the same address, another school", betaStudent(who({ si: ["999"] }), ENV), false);
check("any address, the school's id", betaStudent(who({ sd: "elsewhere.schoology.com" }), ENV));
check("a sign-in with no school id (an API key, or an old one)", [betaStudent(who({ si: undefined, sd: undefined }), ENV), betaStudent(who({ si: undefined }), ENV)], [false, false]);
check("BETA_SCHOOL not set: nobody", [betaStudent(who(), {}), betaStudent(who(), { BETA_SCHOOL: "" })], [false, false]);
check("the other lists of schools don't count", betaStudent(who(), { UNLIMITED_ASK_SCHOOLS: SCHOOL, AVERAGES_SCHOOL_IDS: SCHOOL, FULLSCREEN_SCHOOLS: "app.schoology.com" } as any), false);
check("spaces, several, and a typo that isn't an id", [betaStudent(who(), { BETA_SCHOOL: ` ${SCHOOL} ` }), betaStudent(who(), { BETA_SCHOOL: `5, ${SCHOOL}` }), betaStudent(who(), { BETA_SCHOOL: "app.schoology.com" })], [true, true, false]);
check("the demo: never", betaStudent({ uid: DEMO_UID, si: [SCHOOL] } as any, ENV), false);
check("switch on: everyone", schoolFeature({ ...ENV, FEATURES_ON: "blueprints" }, "blueprints", who({ si: ["999"] })));
{
  const other = await cookieFor({ si: ["999"], uid: "78" });
  check("another school's student: off everywhere", [(await call("GET", "/blueprints/access", { cookie: other })).status, (await call("PUT", "/blueprints/access", { cookie: other, json: {} })).status, (await call("POST", "/blueprints/pass", { cookie: other, json: {} })).status], [503, 503, 503]);
  check("  and the app is told so", [(await call("GET", "/config/features", { cookie: other })).data.features.blueprints, (await call("GET", "/config/features")).data.features.blueprints, (await call("GET", "/config/features", { cookie: null })).data.features.blueprints], [false, true, false]);
}

console.log("\nallowing it");
check("not allowed yet", (await call("GET", "/blueprints/access")).data, { on: false, since: null });
check("no pass before that", [(await call("POST", "/blueprints/pass", { json: {} })).status, (await call("POST", "/blueprints/pass", { json: {} })).data], [403, { error: "not_allowed" }]);
check("signed out: 401", (await call("PUT", "/blueprints/access", { cookie: null, json: {} })).status, 401);
for (const origin of [BP, "https://evil.example", "https://averages.app"]) check(`can't be allowed from ${origin}`, (await call("PUT", "/blueprints/access", { origin, json: {} })).status, 403);
check("still nothing kept", storeFor("77").size, 0);
{ const a = await allow(), b = await allow(); check("allowed, and again changes nothing", [a.data.on, a.data.since === b.data.since], [true, true]); }
check("what's kept: when, and nothing about them", Object.keys(JSON.parse(storeFor("77").get("blueprints:77")!)).sort(), ["at", "cut", "used"]);
check("Incognito: no", (await call("PUT", "/blueprints/access", { cookie: await cookieFor({ uid: "79", inc: true }), json: {} })).status, 403);

console.log("\na pass");
check("only our app can ask for one", (await call("POST", "/blueprints/pass", { origin: BP, json: {} })).status, 403);
check("only as JSON (a form on another page can't)", (await call("POST", "/blueprints/pass", { json: {}, type: "text/plain" })).status, 415);
const p1 = await pass();
check("sealed: no sign-in to read in it", /TOKEN|Sam|sam@/.test(Buffer.from(p1.replace(/[-_.]/g, "A"), "base64").toString("latin1") + p1), false);
check("only Blueprints can open it", [(await open(p1, { origin: APP })).status, (await open(p1, { origin: "https://evil.example" })).status, (await open(p1, { origin: null })).status], [403, 403, 403]);
const first = await open(p1);
check("opened: a key and the grades", [first.status, typeof first.data.key, first.data.classes.length], [200, "string", 2]);
check("the second time: no", [(await open(p1)).status, (await open(p1)).data], [401, { error: "expired" }]);
{ const p = await pass(), two = await Promise.all([open(p), open(p), open(p)]); check("three at the same moment: one gets in", two.map((r) => r.status).sort(), [200, 401, 401]); }
check("made-up ones", [(await open("x.y")).status, (await open("")).status, (await open(5)).status, (await open("a".repeat(9000))).status], [401, 401, 401, 401]);
check("a session cookie isn't a pass, or a key", [(await open(SAM.split("=").slice(1).join("="))).status, (await grades(SAM.split("=").slice(1).join("="))).status], [401, 401]);
check("a pass isn't a key", (await grades(await pass())).status, 401);
{ const g: Grant = { id: "old", session: { ...who(), exp: Date.now() / 1000 + 9999 }, made: Date.now(), allowed: 1 }; check("sealed for something else", (await open(await sealValue(g, SECRET, "blueprints-key-v1", 60))).status, 401); }
check("a minute later it has run out", (await open(await sealValue({ id: "z", session: { ...who(), exp: Date.now() / 1000 + 9999 }, made: Date.now(), allowed: 1 }, SECRET, "blueprints-pass-v1", -1))).status, 401);

console.log("\nthe grades");
const D = first.data;
check("the term's name", D.term, "Quarter 2");
check("the class, with Schoology's own grade", [D.classes[0].n, D.classes[0].per, D.classes[0].pct, D.partial], ["Algebra 2", "1", 88.5, false]);
check("categories in the teacher's order, with how they're averaged", D.classes[0].cats.map((k: any) => [k.n, k.w, !!k.each, k.drop ?? 0, k.a.length]), [["Tests", 60, false, 0, 1], ["Homework", 40, true, 1, 2]]);
check("a score", D.classes[0].cats[0].a[0], { id: "101", t: "Unit 1", s: 40, p: 50, at: at * 1000 });
check("not graded yet: null, with when it's due where the student is", D.classes[0].cats[1].a.find((a: any) => a.id === "103"), { id: "103", t: "HW 2", s: null, p: 10, at: Date.UTC(2027, 0, 6, 7, 59) });
check("excused work isn't there", JSON.stringify(D).includes("excused"), false);
check("a class with nothing in it still comes", [D.classes[1].n, D.classes[1].pct], ["Art 1", null]);
check("nothing about who they are", /Sam|Rivera|sam@|TOKEN|"77"/.test(first.text), false);
check("a mark that stays the same, and differs from student to student", [/^[0-9a-f]{24}$/.test(D.student), D.student === (await open(await pass())).data.student], [true, true]);
check("never kept by a browser or in between", first.res.headers.get("Cache-Control"), "private, no-store");
{ const r = await grades(D.key); check("again with the key", [r.status, r.data.classes.length, "key" in r.data], [200, 2, false]); }
check("another site with a real key: no", [(await grades(D.key, { origin: "https://evil.example" })).status, (await grades(D.key, { origin: null })).status], [403, 403]);
check("a key opens nothing else", (await Promise.all(["/data/bundle", "/data/grades", "/auth/me", "/messages", "/sync/settings", "/account/export", "/blueprints/access"].map((x) => call("GET", x, { cookie: null, key: D.key })))).map((r) => r.status), [401, 401, 401, 401, 401, 401, 401]);
check("the session cookie counts for nothing here", (await grades("", { cookie: SAM })).status, 401);
{ const g = await openKey(D.key, SECRET); check("the key holds no name, email or photo", [!!g, "p" in g!.session], [true, false]); check("and lasts 8 hours at most", await openKey(D.key, SECRET, Date.now() + 16 * 86400e3), null); }

console.log("\nCORS");
{
  const pre = (path: string, origin: string) => worker.fetch(new Request(API + path, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization" } }), ENV, CTX) as Promise<Response>;
  const a = await pre("/blueprints/grades", BP), b = await pre("/data/bundle", BP), e = await pre("/blueprints/grades", "https://evil.example");
  check("Blueprints may call its own routes, without cookies", [a.headers.get("Access-Control-Allow-Origin"), a.headers.get("Access-Control-Allow-Credentials")], [BP, null]);
  check("and no other route", b.headers.get("Access-Control-Allow-Origin"), APP);
  check("another site isn't let in", e.headers.get("Access-Control-Allow-Origin") === "https://evil.example", false);
  check("localhost isn't either, on the real API", (await grades(D.key, { origin: "http://localhost:8790" })).status, 403);
}

console.log("\nstopping");
{
  const k = (await open(await pass())).data.key;
  await new Promise((r) => setTimeout(r, 3));
  await call("DELETE", "/auth/session"); await settle();
  check("signing out ends the key", [(await grades(k)).status, (await grades(k)).data], [401, { error: "expired" }]);
  check("  but they don't have to allow it again", (await call("GET", "/blueprints/access")).data.on);
  await new Promise((r) => setTimeout(r, 3));
  const k2 = (await open(await pass())).data.key, p2 = await pass();
  check("a new one works", (await grades(k2)).status, 200);
  check("another school's rule or the switch off: stops", (await grades(k2, { env: { BETA_SCHOOL: "5" } })).status, 503);
  check("can't be turned off from another site", (await call("DELETE", "/blueprints/access", { origin: BP })).status, 403);
  check("turned off in Settings", (await call("DELETE", "/blueprints/access")).data, { on: false, since: null });
  check("  the key and an unused pass stop", [(await grades(k2)).status, (await grades(k2)).data.error, (await open(p2)).status], [403, "not_allowed", 403]);
  check("  nothing is kept", storeFor("77").size, 0);
  await new Promise((r) => setTimeout(r, 3));
  await allow();
  check("  allowed again: old keys stay dead", (await grades(k2)).status, 403);
  check("turning it off works while the switch is off", (await call("DELETE", "/blueprints/access", { env: { BETA_SCHOOL: "" } })).status, 200);
  await allow();
  const k3 = (await open(await pass())).data.key;
  endedAt = Math.floor(Date.now() / 1000) + 5;
  check("signed out everywhere: stops", (await grades(k3)).status, 401);
  endedAt = 0;
  schoologyStatus = 401;
  check("Schoology no longer takes the sign-in", (await grades(k3)).status, 401);
  schoologyStatus = 503;
  { const p = await pass(), r = await open(p); check("Schoology is down: said so, with the key, so it can try again", [r.status, r.data.error, typeof r.data.key], [502, "schoology_error", "string"]); }
  schoologyStatus = 200;
  check("a new SESSION_SECRET: keys from before still open", (await grades(k3, { env: { SESSION_SECRET: "the-next-secret", SESSION_SECRET_PREVIOUS: SECRET } })).status, 200);
  check("in the data download", (await call("GET", "/account/export")).data.connectedApps.blueprints.allowed);
}

console.log("\ntranslated names");
{
  const AI = { run: async (_m: string, input: any) => ({ response: Object.fromEntries(Object.entries(JSON.parse(input.messages[1].content)).map(([n, t]) => [n, `es:${t}`])) }) };
  const key = (await open(await pass())).data.key;
  const names = (o: object = {}) => call("POST", "/blueprints/translate", { cookie: null, origin: BP, key, json: { to: "es", texts: ["Logs quiz"] }, env: { AI }, ...o });
  const ok = await names();
  check("with the key: translated, not cached", [ok.status, ok.data, ok.res.headers.get("Cache-Control")], [200, { texts: ["es:Logs quiz"] }, "private, no-store"]);
  check("no key, a cookie instead: refused", (await names({ key: undefined, cookie: SAM })).status, 401);
  check("from the app or another site: refused", [(await names({ origin: APP })).status, (await names({ origin: "https://evil.example" })).status], [403, 403]);
  const BILLING: any = { idFromName: (n: string) => n, get: () => ({ status: async () => ({ status: "canceled" }) }), jurisdiction: () => BILLING };
  const noPlus = await names({ env: { AI, BILLING, FEATURES_ON: "billing,server-translate", STRIPE_SECRET_KEY: "sk_test_" + "x".repeat(24) } });
  check("billing on, no Plus: refused", [noPlus.status, noPlus.data.error], [403, "plus_required"]);
  check("the same limit as in the app", ruleFor("POST", "/blueprints/translate")?.name, "translate");
}

console.log("\nthe parts");
check("limits: grades and passes per student, opening per address", ["/blueprints/grades GET", "/blueprints/pass POST", "/blueprints/open POST", "/blueprints/access GET"].map((x) => { const [p, m] = x.split(" "); return ruleFor(m!, p!)?.name; }), ["blueprints", "blueprints", "launch", "data"]);
{
  const k = (await open(await pass())).data.key; resetRateLimits(); let last = 0;
  for (let i = 0; i < 11; i++) { const h = new Headers({ Origin: BP, Authorization: `Bearer ${k}` }); last = ((await worker.fetch(new Request(API + "/blueprints/grades", { headers: h }), ENV, CTX)) as Response).status; }
  check("the 11th in a minute waits", last, 429);
}
const PTS = Object.fromEntries(["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D+", "D", "D-", "F"].map((l, i) => [l, 13 - i > 10 ? 10 : 13 - i]));
check("the student's own GPA points come along", (await open(await pass({ points: PTS }))).data.points, PTS);
check("points that aren't", [cleanPoints(null), cleanPoints([]), cleanPoints({ A: 4 }), cleanPoints({ ...PTS, F: "0" }), cleanPoints({ ...PTS, F: 99 }), cleanPoints({ ...PTS, extra: "<b>" })?.extra ?? null], [null, null, null, null, null, null]);
check("Schoology's grade: none, a zero, the right term", [reportedGrade(undefined, ""), reportedGrade({ final_grade: [{ grade: null }] }, ""), reportedGrade({ final_grade: [{ grade: 0 }] }, ""), reportedGrade({ final_grade: [{ period_id: "p1", grade: 70 }, { period_id: "p2", grade: "81.5" }] }, "p2")], [null, null, 0, 81.5]);
{
  const w = (id: string, gp?: string) => ({ title: id, points: 10, graded: true, score: 5, id, ...(gp ? { gp } : {}) });
  const book = { categories: [{ name: "All work", weight: 100, assignments: [w("1", "p1"), w("2", "p2"), w("3")] }, { name: "No category", weight: 0, assignments: [w("4")] }] } as any;
  check("only this term's work, and only what counts", categoriesFor(book, new Set(["p2"])).map((k) => k.a.map((a) => a.id)), [["2", "3"]]);
  check("one term: all of it", categoriesFor(book, null)[0]!.a.length, 3);
}
{
  // extra credit in Schoology is work out of 0: with points it's sent, without any it isn't, and the app's own gradebook never sees it
  const row = (assignment_id: number, grade: unknown, max_points: number, more = {}) => ({ assignment_id, grade, max_points, category_id: 9, ...more });
  const input = {
    categories: [{ id: 9, title: "Tests", weight: 100 }],
    assignments: [{ id: 1, title: "Unit test", max_points: 50, grading_category: 9 }, { id: 2, title: "Corrections", max_points: 0, grading_category: 9 }, { id: 3, title: "Bonus nobody did", max_points: 0, grading_category: 9 }, { id: 5, title: "Excused bonus", max_points: "0", grading_category: 9 }],
    gradeEntry: { period: [{ assignment: [row(1, 40, 50), row(2, 5, 0), row(3, null, 0), row(4, "2.5", 0), row(5, 3, 0, { exception: 1 })] }] },
  };
  const ids = (extra?: boolean) => adaptSchoologyGradebook({ ...input, ...(extra ? { extra } : {}) }).categories[0]!.assignments.map((a) => a.id).sort();
  check("extra credit: only for Blueprints", [ids(), ids(true)], [["1"], ["1", "2", "4"]]);
  check("  with its points, out of 0", categoriesFor(adaptSchoologyGradebook({ ...input, extra: true }), null)[0]!.a.filter((a) => a.p === 0).map((a) => [a.id, a.s]).sort(), [["2", 5], ["4", 2.5]]);
}
{ const s = SYNC.get("5"); await s.putRecord("blueprints:5", JSON.stringify({ at: 1, cut: 0, used: [] })); check("a used pass is remembered", [await usePass(s, "5", "a"), await usePass(s, "5", "a"), await usePass(s, "5", "b")], [true, false, true]); }
check("made for nobody without a permission", await usePass(SYNC.get("6"), "6", "a"), false);
check("a pass is short enough for an address", (await makePass({ ...who(), exp: 2e9 }, 1, PTS as any, SECRET)).length < 2000);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
