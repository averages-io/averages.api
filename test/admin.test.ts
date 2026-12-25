// The admin panel: who gets in (src/adminSession.ts, adminRoutes.ts), and that what a school turns off really is off
// (src/schoolRules.ts). Mostly people trying to get in who shouldn't: students, teachers, admins of somewhere else.
// test/adminNotes.json: notes signed with a made-up key by another program (Python's signxml), so this isn't our code
// checking itself.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/admin.test.ts
import { readFileSync } from "node:fs";
import worker, { forgetWhatSchoolTurnedOff } from "../src/index.ts";
import { ADMIN_COOKIE, ADMIN_MAX_S, ADMIN_PURPOSE, tabHash } from "../src/adminSession.ts";
import { InactivityStore, INACTIVE_MS, RECHECK_MS, forgetNoted } from "../src/inactivity.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { CalendarStore } from "../src/calendar.ts";
import { forgetPlus } from "../src/plus.ts";
import { ADMIN_SWITCHES, KEEP_MS, NEEDS, RULES_KEEP_MS, RULES_WAIT_MS, SWITCHES, SchoolRulesStore, offFor, offSince, schoolOffInBackground, works, type SchoolRecord, type Switch } from "../src/schoolRules.ts";
import { LAUNCH_COOKIE, LaunchError, readLaunch } from "../src/schoologyLaunch.ts";
import { OAUTH_COOKIE } from "../src/schoologySignin.ts";
import { forgetGuards } from "../src/sessionGuard.ts";
import { SESSION_COOKIE, openValue, sealSession, sealValue } from "../src/session.ts";

let passed = 0, failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); } else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
const N: Record<string, string> = JSON.parse(readFileSync(new URL("./adminNotes.json", import.meta.url), "utf8"));
const DAY = 86_400_000, KEY = "KEY40", SECRET = "admin-panel-test-secret", DISTRICT = "5550001";
let clock = Date.parse("2026-12-24T18:02:00Z");
Date.now = () => clock;

/* ── Pretend storage, holding the real store classes ── */
class Storage {
  m = new Map<string, any>(); alarm: number | null = null;
  async get(k: any) { return Array.isArray(k) ? new Map(k.filter((x) => this.m.has(x)).map((x) => [x, structuredClone(this.m.get(x))])) : structuredClone(this.m.get(k)); }
  async put(k: any, v?: any) { if (typeof k === "string") this.m.set(k, structuredClone(v)); else for (const [a, b] of Object.entries(k)) this.m.set(a, structuredClone(b)); }
  async delete(k: string) { return this.m.delete(k); }
  async deleteAll() { this.m.clear(); }
  async list(o: any = {}) { return new Map([...this.m].filter(([k]) => k.startsWith(o.prefix ?? ""))); }
  async setAlarm(t: number) { this.alarm = t; } async getAlarm() { return this.alarm; } async deleteAlarm() { this.alarm = null; }
}
function namespace(Cls: any, env: () => any) {
  const all = new Map<string, any>();
  const ns: any = { all, down: false, idFromName: (n: string) => ({ name: n, toString: () => n }), jurisdiction: () => ns, get: (id: any) => {
    if (!all.has(id.name)) { const o = new Cls({ storage: new Storage(), id }, env()); all.set(id.name, o); }
    const o = all.get(id.name);
    return new Proxy(o, { get: (t, p) => { if (ns.down) return async () => { throw new Error("store down"); }; const v = t[p]; return typeof v === "function" ? v.bind(t) : v; } });
  } };
  return ns;
}

/* ── Pretend Schoology ── */
const PEOPLE: Record<string, any> = {
  "9001": { uid: 9001, name_display: "Dana Reyes", role_id: 700001, school_id: 5550001 },
  "9002": { uid: 9002, name_display: "Mr. Okafor", role_id: 700002, school_id: 5550001 },
  "9003": { uid: 9003, name_display: "Sam Rivera", role_id: 700003, school_id: 5550001 },
};
const ROLES: Record<string, any> = { "700001": { title: "System Admin", faculty: 1 }, "700002": { title: "Teacher", faculty: 1 }, "700003": { title: "Student", faculty: 0 } };
let signedInAs = "9001", rolesWork = true, stripe: string[] = [], subs: any[] = [];
globalThis.fetch = (async (input: any, init: any) => {
  const url = new URL(typeof input === "string" ? input : input.url ?? String(input)), p = url.pathname;
  if (url.host === "api.stripe.com") {
    stripe.push(`${init?.method ?? "GET"} ${p}${p.endsWith("/search") ? "?" + url.searchParams.get("query") : " " + (init?.body ?? "")}`);
    return Response.json(p.endsWith("/search") ? { data: subs, has_more: false } : { id: "sub_1" });
  }
  if (p === "/v1/oauth/request_token") return new Response("oauth_token=REQ1&oauth_token_secret=S1");
  if (p === "/v1/oauth/access_token") return new Response("oauth_token=ACC1&oauth_token_secret=S2");
  if (p === "/v1/users/me") return Response.json(PEOPLE[signedInAs]);
  const role = /^\/v1\/roles\/(\d+)$/.exec(p);
  if (role) return rolesWork ? Response.json(ROLES[role[1]] ?? {}) : new Response("{}", { status: 500 });
  return new Response("{}", { status: 404 });
}) as typeof fetch;

const ENV: any = { SESSION_SECRET: SECRET, SCHOOLOGY_CONSUMER_KEY: KEY, SCHOOLOGY_CONSUMER_SECRET: "s", SCHOOLOGY_SAML_CERT: `-----BEGIN CERTIFICATE-----\n${N.cert}\n-----END CERTIFICATE-----`, FEATURES_ON: "admin-panel,ai-ask,server-translate" };
ENV.SCHOOL_RULES = namespace(SchoolRulesStore, () => ENV);
ENV.INACTIVITY = namespace(InactivityStore, () => ENV);
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const APP = "https://app.averages.io";
const quiet = console.log;
async function go(path: string, o: { method?: string; cookie?: string; tab?: string; json?: unknown; form?: string; text?: string; origin?: string | null; env?: any } = {}): Promise<Response> {
  resetRateLimits();
  const h: Record<string, string> = {};
  if (o.origin !== null) h.Origin = o.origin ?? APP;
  if (o.cookie) h.Cookie = o.cookie;
  if (o.tab) h["X-Averages-Tab"] = o.tab;
  let body: string | undefined;
  if (o.json !== undefined) { h["Content-Type"] = "application/json"; body = JSON.stringify(o.json); }
  if (o.form !== undefined) { h["Content-Type"] = "application/x-www-form-urlencoded"; body = o.form; }
  if (o.text !== undefined) { h["Content-Type"] = "text/plain"; body = o.text; }
  const err = console.error; console.log = () => {}; console.error = () => {};
  try { return await worker.fetch(new Request("https://api.averages.io" + path, { method: o.method ?? (body === undefined ? "GET" : "POST"), redirect: "manual", headers: h, body }), { ...ENV, ...o.env }, CTX); } finally { console.log = quiet; console.error = err; }
}
const cookieOf = (r: Response, name: string) => { const c = r.headers.getSetCookie().filter((x) => x.startsWith(name + "=") && !/Max-Age=0/.test(x)).pop(); return c ? c.split(";")[0] : ""; };
const where = (r: Response) => (r.headers.get("Location") ?? "").replace(APP, "");
const TAB = "t".repeat(43), TAB2 = "u".repeat(43), HASH = await tabHash(TAB);

/** Opens it from Schoology with a note, presses Continue on the admin page, approves as `as`. Where each step went. */
async function tryAdmin(note: string, as: string, o: { env?: any; k?: string } = {}) {
  signedInAs = as;
  const a = await go("/auth/schoology/launch", { form: `SAMLResponse=${encodeURIComponent(N[note])}`, origin: null, env: o.env });
  const launch = cookieOf(a, LAUNCH_COOKIE);
  const b = await go(`/auth/schoology/admin?k=${o.k ?? HASH}`, { cookie: launch, origin: null, env: o.env });
  const pending = cookieOf(b, OAUTH_COOKIE);
  if (!pending) return { first: where(a), second: where(b), admin: "", student: "" };
  const c = await go("/auth/schoology/callback?oauth_token=REQ1", { cookie: `${launch}; ${pending}`, origin: null, env: o.env });
  return { first: where(a), second: "approve", third: where(c), admin: cookieOf(c, ADMIN_COOKIE), student: cookieOf(c, SESSION_COOKIE), raw: c };
}

console.log("what counts as an admin in Schoology's note");
const read = async (k: string) => { try { return (await readLaunch(N[k], { consumerKey: KEY, certs: [N.cert], now: clock })).a ?? null; } catch (e) { return e instanceof LaunchError ? e.code : "CRASH"; } };
check("an admin", await read("admin"), { n: DISTRICT, r: "700001", t: "Lincoln Unified" });
check("a teacher, a student, or a note that doesn't say", [await read("teacher"), await read("teacherEmpty"), await read("student"), await read("studentMissing")], [null, null, null, null]);
check("only a plain, single 1: not true, 12, or two answers", [await read("yesWord"), await read("two"), await read("twice"), await read("list")], [null, null, null, null]);
check("a student whose name or role says admin", await read("studentNamedAdmin"), null);
check("no district to be the admin of", await read("noDistrict"), null);
{
  const x = Buffer.from(N.student, "base64").toString("utf8"), b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
  const forged = x.replace(/(Name="is_admin"><saml:AttributeValue)>0</, "$1>1<");
  let code = "";
  try { await readLaunch(b64(forged), { consumerKey: KEY, certs: [N.cert], now: clock }); } catch (e) { code = (e as LaunchError).code; }
  check("a student who changes the 0 to a 1 breaks the signature", [forged !== x, code], [true, "launch_invalid"]);
}

console.log("\ngetting in");
const ok = await tryAdmin("admin", "9001");
check("an admin: to the admin page, Schoology's Approve, then in", [ok.first, ok.second, ok.third, ok.admin.length > 80], ["/admin?launch=1", "approve", "/admin", true]);
check("never a student session as well", ok.student, "");
const set = ok.raw!.headers.getSetCookie().find((c) => c.startsWith(ADMIN_COOKIE))!;
check("the cookie: this site only, no script can read it, no end date (it goes with the browser)", [/HttpOnly/.test(set), /Secure/.test(set), /SameSite=Strict/.test(set), /Max-Age|Expires/.test(set), /Domain/.test(set)], [true, true, true, false, false]);
const inside: any = await openValue(ok.admin.split("=")[1], SECRET, ADMIN_PURPOSE);
check("nothing in it about the person, and no Schoology key", [Object.keys(inside).sort(), /ACC1|S2|9001|Dana/.test(JSON.stringify(inside))], [["at", "k", "n", "t"], false]);
const inn = { cookie: ok.admin, tab: TAB };
let r = await go("/admin/session", inn);
check("the panel opens with everything on", [r.status, await r.json()], [200, { school: "Lincoln Unified", on: Object.fromEntries(ADMIN_SWITCHES.map((k) => [k, true])) }]);

console.log("\npeople who must not get in");
for (const [who, note, as] of [["a student", "student", "9003"], ["a student (note says nothing)", "studentMissing", "9003"], ["a teacher", "teacher", "9002"], ["a student named like an admin", "studentNamedAdmin", "9003"]] as const) {
  const t = await tryAdmin(note, as);
  check(`${who}: the normal page, and going to the admin one anyway is refused`, [t.first, t.second, t.admin], ["/?launch=1", "/admin?error=not_admin", ""]);
}
let t = await tryAdmin("admin", "9003");
check("an admin's note, but a student is the one signed in to Schoology", [t.third, t.admin, t.student], ["/admin?error=other_account", "", ""]);
t = await tryAdmin("admin", "9002");
check("an admin's note, but a teacher is", [t.third, t.admin], ["/admin?error=other_account", ""]);
PEOPLE["9001"].role_id = 700003;
t = await tryAdmin("admin", "9001");
check("the note says admin but the account's role is a student's now", [t.third, t.admin], ["/admin?error=not_admin", ""]);
PEOPLE["9001"].role_id = 700001; ROLES["700001"].faculty = 0;
t = await tryAdmin("admin", "9001");
check("a role Schoology doesn't call staff", [t.third, t.admin], ["/admin?error=not_admin", ""]);
ROLES["700001"].faculty = 1; rolesWork = false;
t = await tryAdmin("admin", "9001");
check("Schoology can't say what the role is: no", [t.third, t.admin], ["/admin?error=not_admin", ""]);
rolesWork = true; PEOPLE["9001"].school_id = 6660001;
t = await tryAdmin("admin", "9001");
check("the account is in another district than the note", [t.third, t.admin], ["/admin?error=not_admin", ""]);
PEOPLE["9001"].school_id = 5550001;
t = await tryAdmin("oneSchool", "9001");
check("an admin of one school in a district can't change the whole district", [t.first, t.second], ["/admin?launch=1", "/admin?error=one_school"]);
t = await tryAdmin("actingAs", "9001");
check("an admin acting as someone else", [t.first, t.second], ["/admin?launch=1", "/admin?error=acting_as"]);
t = await tryAdmin("admin", "9001", { k: "nope" });
check("without this tab's fingerprint", t.second, "/admin?error=expired");
r = await go(`/auth/schoology/admin?k=${HASH}`, { origin: null });
check("straight to the address, never having come from Schoology", where(r), "/admin?error=expired");

console.log("\nusing the panel without being signed in to it");
const session = async (uid: string, o: any = {}) => `${SESSION_COOKIE}=${await sealSession({ key: "ck", secret: "cs", token: "tk", tokenSecret: "ts", uid, si: [DISTRICT], la: true, sd: "lincolnusd.schoology.com", p: { n: "Sam Rivera", f: "Sam" }, ...o } as any, SECRET)}`;
const student = await session("9003");
const both = async (o: any) => [(await go("/admin/session", o)).status, (await go("/admin/switches", { ...o, method: "PUT", json: { key: "canva", on: false } })).status];
check("nobody", await both({}), [401, 401]);
check("a signed-in student, with a tab key too", await both({ cookie: student, tab: TAB }), [401, 401]);
check("a student's session put in the admin cookie", await both({ cookie: `${ADMIN_COOKIE}=${student.split("=")[1]}`, tab: TAB }), [401, 401]);
check("a made-up cookie; one with a letter changed", [await both({ cookie: `${ADMIN_COOKIE}=abc.def`, tab: TAB }), await both({ cookie: ok.admin.slice(0, -3) + "AAA", tab: TAB })], [[401, 401], [401, 401]]);
check("sealed with the right secret but for something else", await both({ cookie: `${ADMIN_COOKIE}=${await sealValue(inside, SECRET, "schoology-launch", 600)}`, tab: TAB }), [401, 401]);
check("the cookie without the tab's key (a new tab, or the tab was closed)", await both({ cookie: ok.admin }), [401, 401]);
check("the cookie with another tab's key", await both({ cookie: ok.admin, tab: TAB2 }), [401, 401]);
check("from another website, even with both", await both({ ...inn, origin: "https://evil.example" }), [403, 403]);
check("nothing was changed by any of it", Object.values((await (await go("/admin/session", inn)).json()).on).every((x) => x === true), true);

console.log("\nhow long it lasts");
r = await go("/admin/leaving", { cookie: ok.admin, text: TAB2 });
check("another tab closing doesn't end this one", [r.status, cookieOf(r, ADMIN_COOKIE)], [204, ""]);
r = await go("/admin/leaving", { cookie: ok.admin, text: TAB });
const going = cookieOf(r, ADMIN_COOKIE), t0 = clock;
clock = t0 + 10_000;
r = await go("/admin/session", { cookie: going, tab: TAB });
check("a refresh comes back within seconds: still in, for the full time again", [r.status, cookieOf(r, ADMIN_COOKIE).length > 80], [200, true]);
clock = t0 + 25_000;
check("closed for longer than that: over, even with the key", (await go("/admin/session", { cookie: going, tab: TAB })).status, 401);
clock = t0 + 31 * 60_000;
check("left alone for half an hour: over", (await go("/admin/session", inn)).status, 401);
{
  clock = t0; let c = ok.admin, last = 200, h = 0;
  while (h < ADMIN_MAX_S * 1000 + 40 * 60_000 && last === 200) { h += 20 * 60_000; clock = t0 + h; const x = await go("/admin/session", { cookie: c, tab: TAB }); last = x.status; c = cookieOf(x, ADMIN_COOKIE) || c; }
  check("kept open all day: Schoology is asked again after 8 hours", [last, h <= ADMIN_MAX_S * 1000 + 20 * 60_000, h >= ADMIN_MAX_S * 1000], [401, true, true]);
  clock = t0;
}
r = await go("/admin/session", { ...inn, method: "DELETE" });
check("Log out clears it", [r.status, /Max-Age=0/.test(r.headers.getSetCookie().find((c) => c.startsWith(ADMIN_COOKIE)) ?? "")], [200, true]);
r = await go("/admin/leaving", { cookie: ok.admin, text: TAB, origin: "https://evil.example" });
check("another site can't end it", r.status, 403);

console.log("\nswitched off for everyone (the admin-panel switch)");
const OFF = { FEATURES_ON: "ai-ask,server-translate" };
t = await tryAdmin("admin", "9001", { env: OFF });
check("an admin gets the same page as before, and no panel", [t.first, t.second], ["/?launch=1", "/admin?error=not_open"]);
check("someone already in is out", (await go("/admin/session", { ...inn, env: OFF })).status, 503);
t = await tryAdmin("admin", "9001", { env: { ...OFF, AVERAGES_SCHOOL_IDS: DISTRICT } });
check("the Averages.io school can still try it", t.third, "/admin");

console.log("\nchanging switches");
// a fresh sign-in each time, so moving the clock never quietly signs the admin out
const fresh = async () => ({ cookie: `${ADMIN_COOKIE}=${await sealValue({ n: DISTRICT, t: "Lincoln Unified", k: HASH, at: Math.floor(clock / 1000) }, SECRET, ADMIN_PURPOSE, 600)}`, tab: TAB });
const flip = async (key: any, on: any, o: any = {}) => { const x = await go("/admin/switches", { ...(await fresh()), method: "PUT", json: { key, on }, ...o }); if (x.status === 401) throw new Error("the admin isn't signed in"); return [x.status, x.status === 200 ? (await x.json()).on[key] : (await x.json()).error]; };
check("off, then on", [await flip("canva", false), await flip("canva", true)], [[200, false], [200, true]]);
check("anything that isn't a switch", [await flip("everything", false), await flip("__proto__", false), await flip("canva", "no"), await flip("canva", 0), await flip(["canva"], false)], [[400, "invalid_body"], [400, "invalid_body"], [400, "invalid_body"], [400, "invalid_body"], [400, "invalid_body"]]);
check("what Plus includes has no switch of its own: Plus is all or nothing", [await flip("ask", false), await flip("bell", false), await flip("cal", false), await flip("lang", false)], Array(4).fill([400, "invalid_body"]));
check("and the panel isn't told about any", Object.keys((await (await go("/admin/session", inn)).json()).on), ["plus", "canva", "drive", "sync", "photo", "board"]);
const other = { cookie: `${ADMIN_COOKIE}=${await sealValue({ n: "6660001", t: "Other", k: HASH, at: Math.floor(clock / 1000) }, SECRET, ADMIN_PURPOSE, 600)}`, tab: TAB };
await flip("canva", false, other);
check("one district's switches never touch another's", [(await (await go("/admin/session", inn)).json()).on.canva, (await (await go("/admin/session", other)).json()).on.canva], [true, false]);

console.log("\nevery switch, for a student in that district");
/** Each way in that a switch has to close: method, path, body. The answer while it's on must not be the closed one. */
const DOORS: Record<Switch, [string, string, unknown?][]> = {
  plus: [["POST", "/billing/checkout", {}], ["POST", "/ai/ask", { q: "x" }], ["POST", "/translate", {}], ["POST", "/push/subscribe", {}], ["POST", "/calendar", {}]],
  ask: [["POST", "/ai/ask", { q: "what is due" }], ["POST", "/ai/sh", { cmd: "grant boxes=grades" }]],
  bell: [["POST", "/push/subscribe", {}], ["POST", "/push/status", {}], ["POST", "/push/touch", {}], ["PUT", "/push/types", {}], ["POST", "/push/test", {}]],
  cal: [["GET", "/calendar/status"], ["POST", "/calendar", {}], ["POST", "/calendar/touch", {}]],
  lang: [["POST", "/translate", { to: "es", texts: ["Hi"] }]],
  canva: [["GET", "/canva/status"], ["GET", "/canva/connect"], ["GET", "/canva/designs"], ["POST", "/canva/edit", {}], ["POST", "/canva/save", {}], ["GET", "/canva/drafts"]],
  drive: [["GET", "/cloud/status"], ["GET", "/cloud/gdrive/connect"], ["GET", "/cloud/onedrive/connect"], ["POST", "/cloud/gdrive/token", {}], ["POST", "/cloud/onedrive/token", {}], ["GET", "/cloud/gdrive/drafts"]],
  sync: [["PUT", "/sync/settings", { settings: {} }], ["POST", "/sync/seen", {}], ["PUT", "/streak", {}], ["GET", "/media/photo"], ["POST", "/billing/checkout", {}], ["GET", "/leaderboard/12"], ["GET", "/cloud/gdrive/connect"], ["POST", "/push/subscribe", {}], ["POST", "/ai/ask", { q: "x" }], ["GET", "/canva/designs"]],
  photo: [["GET", "/media/photo/share"], ["POST", "/media/photo/share", { on: true }], ["GET", "/media/peer/9002"]],
  board: [["GET", "/leaderboard/12"], ["POST", "/leaderboard/12/join", {}], ["POST", "/leaderboard/12/sync", {}], ["PUT", "/leaderboard/12", {}]],
};
const closed = async (x: Response) => { if (x.status === 401) throw new Error("the pretend student isn't signed in"); const to = where(x); if (/feature_off|incognito/.test(to)) return true; const b: any = await x.clone().json().catch(() => null); return (x.status === 503 && b?.error === "feature_off") || (x.status === 403 && ["incognito_mode", "not_available_under_13", "access_denied", "plus_required"].includes(b?.error)); };
const knock = async (cookie: string, k: Switch, env?: any) => { const out: boolean[] = []; for (const [m, p, j] of DOORS[k]) out.push(await closed(await go(p, { method: m, cookie, json: j, env }))); return out; };
const BILL = { FEATURES_ON: ENV.FEATURES_ON + ",billing" };
const elsewhere = await session("9103", { si: ["6660009"] });
DOORS.plus.push(...DOORS.ask, ...DOORS.bell, ...DOORS.cal, ...DOORS.lang);
for (const k of ADMIN_SWITCHES) {
  const env = k === "plus" || k === "sync" ? BILL : undefined;
  const before = await knock(student, k, env);
  await flip(k, false);
  const after = await knock(student, k, env), others = await knock(elsewhere, k, env);
  await flip(k, true);
  const back = await knock(student, k, env);
  check(`${k}: open, then every way in is closed, a student elsewhere isn't affected, then open again`, [before.includes(true), after.every(Boolean), others.includes(true), back.includes(true)], [false, true, false, false]);
}
await flip("canva", false);
check("turning off or disconnecting your own things always works", [await closed(await go("/canva/connection", { method: "DELETE", cookie: student })), await closed(await go("/push", { method: "DELETE", cookie: student })), await closed(await go("/calendar", { method: "DELETE", cookie: student }))], [false, false, false]);
await flip("photo", false);
check("so does hiding your photo", await closed(await go("/media/photo/share", { method: "POST", json: { on: false }, cookie: student })), false);

console.log("\nwhat the app is told");
let f: any = await (await go("/config/features", { cookie: student })).json();
check("canva and photos off, by the school; the rest as before", [f.features["canva-integration"], f.features["ai-ask"], f.school], [false, true, ["canva", "photo"]]);
r = await go("/config/features", { cookie: student });
check("never kept where another student could get it", [r.headers.get("Cache-Control"), r.headers.get("Vary")?.includes("Cookie")], ["private, max-age=30", true]);
f = await (await go("/config/features")).json();
check("nobody signed in, or another school: nothing about it", [f.features["canva-integration"], "school" in f, "school" in (await (await go("/config/features", { cookie: elsewhere })).json())], [true, false, false]);
await flip("canva", true); await flip("photo", true); await flip("sync", false);
let me: any = await (await go("/auth/me", { cookie: student })).json();
check("sync off: Incognito, and why", [me.incognito, me.schoolIncognito, me.schoolOff.includes("sync"), me.schoolOff.includes("drive")], [true, true, true, false]);
r = await go("/auth/me", { cookie: student });
check("their sign-in itself isn't changed", cookieOf(r, SESSION_COOKIE), "");
await flip("sync", true);
me = await (await go("/auth/me", { cookie: student })).json();
check("back on: Classic again, as if nothing happened", [me.incognito, "schoolOff" in me], [false, false]);
const kid = await session("9004", { inc: true });
me = await (await go("/auth/me", { cookie: kid })).json();
check("someone under 13 stays in Incognito whatever the school picks", [me.incognito, "schoolIncognito" in me], [true, false]);

console.log("\nhow long pages wait for it");
{
  const store = ENV.SCHOOL_RULES.all.get(DISTRICT), tick = () => new Promise((r) => setTimeout(r, 5));
  const canva = async () => closed(await go("/canva/designs", { cookie: student }));
  await flip("canva", true); await canva();
  // turned off through another Worker copy: this one hasn't heard
  await store.set(DISTRICT, "canva", false, clock);
  clock += RULES_KEEP_MS + 1000;
  const first = await canva(); await tick();
  check("a change made elsewhere: asked for behind one request, in place for the next", [first, await canva()], [false, true]);
  await store.set(DISTRICT, "canva", true, clock); clock += RULES_WAIT_MS + 1000;
  await canva(); await store.set(DISTRICT, "canva", false, clock); clock += RULES_WAIT_MS + 1000;
  check("over a minute old: never used, the request waits for the new answer", await canva(), true);
  // an older answer that comes back late doesn't undo a switch changed here meanwhile
  clock += RULES_KEEP_MS + 1000;
  const read = store.read.bind(store); let let_go: () => void = () => {}; const held = new Promise<void>((r) => { let_go = r; });
  store.read = async () => { const r = await read(); await held; return r; };
  await canva(); store.read = read; await flip("canva", true); let_go(); await tick();
  check("an answer that comes back late doesn't undo a newer change", await canva(), false);
  // the two lookups every request makes run together, not one after the other
  let now = 0, most = 0; const slow = async (v: any) => { most = Math.max(most, ++now); await tick(); now--; return v; };
  const ns = (o: any): any => { const n: any = { jurisdiction: () => n, idFromName: (x: string) => x, get: () => o }; return n; };
  forgetGuards();
  r = await go("/auth/me", { cookie: student, env: { SESSIONS: ns({ endedAt: () => slow(0) }), SCHOOL_RULES: ns({ read: () => slow({ off: {} }) }) } });
  check("signed out everywhere and the school's switches are asked at the same time", [r.status, most], [200, 2]);
  forgetGuards();
  r = await go("/auth/me", { cookie: student, env: { SESSIONS: ns({ endedAt: () => slow(9e9) }), SCHOOL_RULES: ns({ read: () => slow({ off: {} }) }) } });
  check("and signed out everywhere still signs them out", r.status, 401);
  forgetGuards();
}

console.log("\nwhen things go wrong");
await flip("plus", false);
clock += RULES_KEEP_MS + 1000; ENV.SCHOOL_RULES.down = true;
check("the store is down: the last answer still counts", [await closed(await go("/ai/ask", { method: "POST", json: { q: "x" }, cookie: student })), await closed(await go("/canva/designs", { cookie: student }))], [true, false]);
clock += 11 * 60_000;
check("down for longer: closed, never open", [await closed(await go("/ai/ask", { method: "POST", json: { q: "x" }, cookie: student })), await closed(await go("/canva/designs", { cookie: student }))], [true, true]);
r = await go("/auth/me", { cookie: student }); me = await r.json();
check("and students can still use the app, in Classic", [r.status, me.incognito], [200, false]);
check("an admin's change isn't said to be saved when it wasn't", await flip("plus", true), [503, "unavailable"]);
ENV.SCHOOL_RULES.down = false; clock = t0;
await flip("plus", true);
const old = await session("9003", { si: undefined }); signedInAs = "9003";
await flip("canva", false);
check("signed in before we kept the school: Schoology is asked", await closed(await go("/canva/designs", { cookie: old })), true);
await flip("canva", true);

console.log("\nthe rules");
const rec = (...ks: Switch[]): SchoolRecord => ({ off: Object.fromEntries(ks.map((k, i) => [k, 1000 + i])) });
check("Plus off takes its four", offFor(rec("plus")), ["plus", "ask", "bell", "cal", "lang"]);
check("sync off takes everything that needs an account; Drive stays", offFor(rec("sync")), SWITCHES.filter((k) => k !== "drive"));
check("a student in a month they paid for keeps the four", offFor(rec("plus"), true), ["plus"]);
check("paid or not, sync off is off", offFor(rec("sync", "plus"), true).includes("ask"), true);
check("nothing needs itself", SWITCHES.every((k) => { let n = 0; for (let a: Switch | undefined = k; a; a = NEEDS[a]) if (++n > 5) return false; return true; }), true);
check("off since the first thing that turned it off", [offSince({ off: { plus: 50, ask: 90 } }, "ask"), offSince({ off: { sync: 10, plus: 50 } }, "bell"), offSince(rec(), "ask")], [50, 10, null]);
check("works", [works(rec("plus"), "ask"), works(rec("ask"), "plus"), works(rec(), "ask")], [false, true, true]);

console.log("\n30 days");
await flip("plus", false);
const rules = ENV.SCHOOL_RULES.all.get(DISTRICT), since = (await rules.read()).off.plus;
clock += 5 * DAY; await flip("plus", false);
check("turning off what's already off doesn't start the 30 days again", (await rules.read()).off.plus, since);
let deleted: string[] = [];
const spy = (name: string) => ({ idFromName: (n: string) => ({ n }), jurisdiction() { return this; }, get: () => new Proxy({}, { get: (_t, p) => async () => { if (/delete|remove|disconnect/i.test(String(p))) deleted.push(name); return null; } }) });
const env30 = { ...ENV, PUSH: spy("push"), CALENDAR: spy("calendar"), CANVA: spy("canva"), CLOUD: spy("cloud") };
let d = await forgetWhatSchoolTurnedOff(env30, "9003", DISTRICT, {}, since + KEEP_MS - 1000);
check("29 days: nothing is deleted, and it looks again exactly when 30 are up", [deleted, d.next, d.all], [[], since + KEEP_MS, false]);
d = await forgetWhatSchoolTurnedOff(env30, "9003", DISTRICT, {}, since + KEEP_MS);
check("30 days: what Plus kept, nothing else", [deleted, Object.keys(d.done)], [["push", "calendar"], ["ask", "bell", "cal"]]);
deleted = []; d = await forgetWhatSchoolTurnedOff(env30, "9003", DISTRICT, d.done, since + KEEP_MS + DAY);
check("not again a day later", deleted, []);
{
  class Pays { async status() { return { plus: true, status: "active" }; } }
  deleted = []; forgetPlus(); d = await forgetWhatSchoolTurnedOff({ ...env30, BILLING: namespace(Pays, () => ENV) }, "9003", DISTRICT, {}, since + 40 * DAY); forgetPlus();
  check("not while they're still in a month they paid for", [deleted, Object.keys(d.done)], [[], []]);
}
await flip("plus", true); deleted = [];
await forgetWhatSchoolTurnedOff(env30, "9003", DISTRICT, {}, since + 90 * DAY);
check("turned back on: never", deleted, []);
deleted = [];
await flip("plus", false);
const off2 = (await rules.read()).off.plus;
await forgetWhatSchoolTurnedOff({ ...env30, ...OFF }, "9003", DISTRICT, {}, off2 + 90 * DAY);
check("not while the admin panel is switched off", deleted, []);
ENV.SCHOOL_RULES.down = true; let threw = false;
try { await forgetWhatSchoolTurnedOff(env30, "9003", DISTRICT, {}, off2 + 90 * DAY); } catch { threw = true; }
ENV.SCHOOL_RULES.down = false;
check("not when it can't tell what's off", [deleted, threw], [[], true]);
await flip("plus", true);

console.log("\neach student's own clock");
forgetNoted(); clock = t0;
const own = new InactivityStore({ storage: new Storage() } as any, ENV) as any, st: Storage = own.ctx.storage;
await own.touch("9003", clock, true, DISTRICT);
check("looks at the school within a week", [st.alarm, (await own.state()).school], [clock + RECHECK_MS, DISTRICT]);
await flip("canva", false);
clock += RECHECK_MS;
console.log = () => {}; await own.alarm(); console.log = quiet;
check("then sooner, when something's 30 days are coming up", st.alarm, Math.min(clock + RECHECK_MS, (await rules.read()).off.canva + KEEP_MS));
const plain = new InactivityStore({ storage: new Storage() } as any, ENV) as any;
await plain.touch("9009", clock, true);
check("without a school: the 6-month clock exactly as before", plain.ctx.storage.alarm, Math.floor(clock / DAY) * DAY + INACTIVE_MS);
await own.touch("9003", clock + DAY, false, DISTRICT);
check("using Averages.io never pushes the look further away", st.alarm! <= clock + RECHECK_MS, true);
await flip("canva", true);

{
  const seen: any[] = [], spyNs: any = { idFromName: (n: string) => n, jurisdiction: () => spyNs, get: () => ({ touch: async (...a: any[]) => { seen.push(a[3]); return null; } }) };
  forgetNoted(); await go("/auth/me", { cookie: student, env: { INACTIVITY: spyNs } });
  forgetNoted(); await go("/auth/me", { cookie: student, env: { INACTIVITY: spyNs, ...OFF } });
  check("the school is only kept where the panel is on", seen, [DISTRICT, ""]);
}

console.log("\npaying students");
// an alarm is gone once it goes off, as in the real store
const ring = async () => { rules.ctx.storage.alarm = null; await rules.alarm(); };
clock = t0; stripe = []; subs = [{ id: "sub_1", status: "active" }, { id: "sub_2", status: "active", cancel_at_period_end: true }, { id: "sub_3", status: "canceled" }];
ENV.STRIPE_SECRET_KEY = "sk_test_" + "x".repeat(24);
await flip("plus", false);
check("nothing happens at Stripe for a day, in case it was a wrong click", [stripe, rules.ctx.storage.alarm], [[], clock + DAY]);
console.log = () => {}; await ring(); console.log = quiet;
check("then only plans that would renew are set to end after the month they paid for", stripe, [`GET /v1/subscriptions/search?metadata['school']:'${DISTRICT}'`, "POST /v1/subscriptions/sub_1 cancel_at_period_end=true"]);
check("and it looks again every day while Plus is off", rules.ctx.storage.alarm, clock + DAY);
stripe = []; clock += DAY; subs = [{ id: "sub_1", status: "active", cancel_at_period_end: true }, { id: "sub_9", status: "active" }];
console.log = () => {}; await ring(); console.log = quiet;
check("so a plan someone kept going doesn't renew either", stripe.filter((x) => x.startsWith("POST")), ["POST /v1/subscriptions/sub_9 cancel_at_period_end=true"]);
check("nobody is ever sent money or ended early", stripe.some((x) => /refund|DELETE|credit/i.test(x)), false);
await flip("plus", true); stripe = [];
check("back on: nothing more happens", rules.ctx.storage.alarm, null);
await flip("sync", false);
check("sync off takes Plus with it, so those plans don't renew either", rules.ctx.storage.alarm, clock + DAY);
await flip("canva", false); await flip("canva", true);
check("another switch meanwhile changes nothing about that", rules.ctx.storage.alarm, clock + DAY);
console.log = () => {}; await ring(); console.log = quiet;
check("(they are ended)", stripe.filter((x) => x.startsWith("POST")).length, 1);
stripe = []; await flip("plus", false); await flip("sync", true);
check("sync back on with Plus still off: still counting", rules.ctx.storage.alarm !== null, true);
{
  const e = rules.env, on = e.FEATURES_ON; e.FEATURES_ON = OFF.FEATURES_ON ?? ""; delete e.AVERAGES_SCHOOL_IDS;
  console.log = () => {}; await ring(); console.log = quiet; e.FEATURES_ON = on;
  check("the admin panel switched off since: nobody's plan is touched", stripe, []);
}
await flip("plus", true);
await rules.ctx.storage.put("r", { off: { ask: 5, bell: 5, canva: 5 } });
check("a feature turned off by itself before there was one switch: it's back", (await rules.read()).off, { canva: 5 });
await rules.ctx.storage.put("r", { off: {} }); stripe = [];

console.log("\nwork with nobody signed in");
const bg = (k: Switch, paid = false) => { const e = console.error; console.error = () => {}; return schoolOffInBackground(ENV, { si: [DISTRICT] }, k, async () => paid).finally(() => { console.error = e; }); };
check("notifications: sent while on", await bg("bell"), false);
await flip("sync", false);
check("not while the school has sync off", await bg("bell", true), true);
await flip("sync", true); await flip("plus", false);
check("Plus off: not, unless they're in a month they paid for", [await bg("bell"), await bg("bell", true)], [true, false]);
await flip("plus", true);
clock += 20 * 60_000; ENV.SCHOOL_RULES.down = true;
check("can't tell: waits (null), never sends and never deletes", await bg("bell"), null);
ENV.SCHOOL_RULES.down = false;
check("a sign-in from before we kept the school", await schoolOffInBackground(ENV, {}, "bell", async () => false), false);
{
  const env = { PUSH_SECRET: "push-secret-for-the-test", CALENDAR: namespace(CalendarStore, () => ENV) };
  const made: any = await (await go("/calendar", { method: "POST", json: { tz: "UTC" }, cookie: student, env })).json();
  const file = new URL(made.url ?? "https://x/none").pathname, feed = async () => { const x = await go(file, { origin: null, env }); return [x.status, /Calendar sync is off/.test(await x.text())]; };
  const on = await feed();
  await flip("plus", false);
  const off = await feed();
  await flip("plus", true);
  check("the calendar link: says it's off while it is, and the same link works again after", [on[1], off, (await feed())[1]], [false, [200, true], false]);
}
{
  class Bill { async status() { return { plus: true, status: "active", cancelAtPeriodEnd: true }; } async customerId() { return "cus_1"; } }
  const env = { ...BILL, BILLING: namespace(Bill, () => ENV) };
  forgetPlus(); await flip("plus", false);
  const got = [await closed(await go("/ai/ask", { method: "POST", json: { q: "x" }, cookie: student, env })), await closed(await go("/billing/checkout", { method: "POST", json: {}, cookie: student, env }))];
  await flip("plus", true); await flip("sync", false);
  got.push(await closed(await go("/ai/ask", { method: "POST", json: { q: "x" }, cookie: student, env })));
  const b: any = await (await go("/billing/status", { cookie: student, env })).json();
  await flip("sync", true); forgetPlus();
  check("mid-month with Plus off: keeps Ask A.I., can't buy again. Sync off: loses it", got, [false, true, true]);
  check("and can still see their plan is ending", [b.plus, b.cancelAtPeriodEnd], [true, true]);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
