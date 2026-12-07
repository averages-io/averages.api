// The on-time streak (src/streak.ts, GET/PUT/DELETE /streak): one number, Classic mode only. And switching to
// Incognito (POST /account/incognito), which deletes it with everything else.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/streak.test.ts
import worker from "../src/index.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { cleanStreak } from "../src/streak.ts";
import { sealSession, SESSION_COOKIE } from "../src/session.ts";

let passed = 0, failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); } else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

// Nothing here may reach the internet.
globalThis.fetch = (async (input: RequestInfo | URL) => { throw new Error(`unexpected call: ${String(input)}`); }) as typeof fetch;

const U = "48151623";
const SECRET = "streak-test-secret";
// the per-student store, faked: deleteKey removes one key, deleteRecord (turning sync off) removes everything
const STORE = new Map<string, string>();
const SYNC: any = { jurisdiction() { return SYNC; }, idFromName: (n: string) => n, get: () => ({
  getRecord: async (k: string) => STORE.get(k) ?? null, putRecord: async (k: string, v: string) => { STORE.set(k, v); },
  deleteKey: async (k: string) => { STORE.delete(k); }, deleteRecord: async () => { STORE.clear(); } }) };
const ENV: any = { SESSION_SECRET: SECRET, SYNC };
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const SESSION = { token: "t", tokenSecret: "s", key: "k", secret: "s", uid: U };
const cookie = `${SESSION_COOKIE}=${await sealSession(SESSION as any, SECRET)}`;
const kid = `${SESSION_COOKIE}=${await sealSession({ ...(SESSION as any), inc: true }, SECRET)}`;
const APP = "https://app.averages.io";
async function req(method: string, path: string, opts: { body?: unknown; raw?: string; cookie?: string; origin?: string; env?: any } = {}) {
  resetRateLimits();
  const headers = new Headers({ "Content-Type": "application/json" });
  if (opts.cookie !== "") headers.set("Cookie", opts.cookie ?? cookie);
  if (opts.origin !== "") headers.set("Origin", opts.origin ?? APP);
  const body = opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
  const res = await worker.fetch(new Request(`https://api.averages.io${path}`, { method, headers, body }), opts.env ?? ENV, CTX);
  return { status: res.status, data: (await res.json().catch(() => null)) as any };
}

console.log("\ncleanStreak");
check("whole numbers from 0", [cleanStreak(0), cleanStreak(3), cleanStreak(10_000)], [0, 3, 10_000]);
check("anything else is refused", [cleanStreak(-1), cleanStreak(2.5), cleanStreak("3"), cleanStreak(10_001), cleanStreak(NaN), cleanStreak(null)], [null, null, null, null, null, null]);

console.log("\n/streak");
{
  check("nothing saved yet", (await req("GET", "/streak")).data, { streak: null });
  check("signed out: 401", (await req("GET", "/streak", { cookie: "" })).status, 401);
  const put = await req("PUT", "/streak", { body: { streak: 3 } });
  check("saved", [put.status, put.data], [200, { streak: 3 }]);
  check("read back", (await req("GET", "/streak")).data, { streak: 3 });
  check("only the number is kept, under its own key", [...STORE.entries()], [[`streak:${U}`, "3"]]);
  check("saving needs our app", (await req("PUT", "/streak", { origin: "https://evil.example", body: { streak: 9 } })).status, 403);
  check("not a whole number: refused", (await req("PUT", "/streak", { body: { streak: 1.5 } })).status, 400);
  check("a string: refused", (await req("PUT", "/streak", { body: { streak: "4" } })).status, 400);
  check("anything besides the number: refused, nothing more is kept", [(await req("PUT", "/streak", { body: { streak: 4, assignment: "3124", title: "Cell Energy Worksheet" } })).status, STORE.get(`streak:${U}`)], [400, "3"]);
  check("not JSON: refused", (await req("PUT", "/streak", { raw: "streak=4" })).status, 400);
  check("still 3 after the refusals", (await req("GET", "/streak")).data, { streak: 3 });
  check("starting over: 0 is saved", (await req("PUT", "/streak", { body: { streak: 0 } })).data, { streak: 0 });

  STORE.set(`sync:${U}`, "{\"settings\":{}}");
  await req("PUT", "/streak", { body: { streak: 5 } });
  check("deleting needs our app", (await req("DELETE", "/streak", { origin: "https://evil.example" })).status, 403);
  const del = await req("DELETE", "/streak");
  check("deleted: only the streak, synced settings stay", [del.status, STORE.has(`streak:${U}`), STORE.has(`sync:${U}`)], [200, false, true]);
  check("reads as nothing saved", (await req("GET", "/streak")).data, { streak: null });

  check("Incognito (under 13): can't save", (await req("PUT", "/streak", { cookie: kid, body: { streak: 2 } })).status, 403);
  check("nor read", (await req("GET", "/streak", { cookie: kid })).status, 403);
  check("but can delete", (await req("DELETE", "/streak", { cookie: kid })).status, 200);
  check("no store configured: 503, nothing saved", (await req("PUT", "/streak", { env: { SESSION_SECRET: SECRET }, body: { streak: 2 } })).status, 503);
}

console.log("\nswitching to Incognito (POST /account/incognito) deletes everything, signed in still");
{
  STORE.clear();
  STORE.set(`sync:${U}`, "{\"settings\":{}}"); STORE.set(`ask:${U}`, "{\"on\":true}"); STORE.set(`streak:${U}`, "6");
  check("from another site: refused, nothing deleted", [(await req("POST", "/account/incognito", { origin: "https://evil.example", body: {} })).status, STORE.size], [403, 3]);
  const r = await req("POST", "/account/incognito", { body: {} });
  check("ok, and nothing about the student is left in the store", [r.status, r.data, STORE.size], [200, { ok: true }, 0]);
  check("still signed in afterward", (await req("GET", "/streak")).status, 200);
  check("signed out: 401", (await req("POST", "/account/incognito", { cookie: "", body: {} })).status, 401);
  // a store that can't delete: the app must hear it, so it doesn't switch with data left behind
  const broken: any = { jurisdiction() { return broken; }, idFromName: (n: string) => n, get: () => ({
    getRecord: async () => null, putRecord: async () => {}, deleteKey: async () => { throw new Error("down"); }, deleteRecord: async () => { throw new Error("down"); } }) };
  const realError = console.error; console.error = () => {};
  const bad = await req("POST", "/account/incognito", { env: { ...ENV, SYNC: broken }, body: {} });
  console.error = realError;
  check("a delete that fails: 502 delete_incomplete, not ok", [bad.status, bad.data?.error], [502, "delete_incomplete"]);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
