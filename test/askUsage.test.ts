// Ask A.I.'s daily allowance (src/askUsage.ts): one shared count per student, kept across Worker copies and browser
// restarts, reset for everyone at midnight UTC.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/askUsage.test.ts
import worker from "../src/index.ts";
import { AskUsage, nextUtcMidnight, storeCounter, usedToday, utcDay } from "../src/askUsage.ts";
import { DAILY_NEURONS, memoryCounter } from "../src/ask.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { sealSession, SESSION_COOKIE } from "../src/session.ts";

let passed = 0, failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); } else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

// A Durable Object's storage, faked: a map plus the alarm time.
function fakeStore() {
  const map = new Map<string, unknown>();
  let alarmAt: number | null = null;
  const storage = {
    async get<T>(k: string) { return map.get(k) as T | undefined; },
    async put(k: string, v: unknown) { map.set(k, structuredClone(v)); },
    async deleteAll() { map.clear(); },
    async setAlarm(t: number) { alarmAt = t; },
  };
  const obj = new (AskUsage as any)({ storage }, {}) as AskUsage;
  return { obj, map, alarm: () => alarmAt };
}

// A namespace of stores, one per name, like env.ASK_USAGE (with the jurisdiction call the API makes).
function fakeNamespace() {
  const stores = new Map<string, ReturnType<typeof fakeStore>>();
  const ns: any = {
    idFromName: (n: string) => n,
    get: (id: string) => { if (!stores.has(id)) stores.set(id, fakeStore()); return stores.get(id)!.obj; },
    jurisdiction: () => ns,
  };
  return { ns, stores };
}

const DAY1 = Date.UTC(2026, 11, 7, 6, 41);           // Dec 6, 10:41 PM Pacific = Dec 7 UTC
const LATE = Date.UTC(2026, 11, 7, 23, 59, 30);       // last minute of the UTC day
const DAY2 = Date.UTC(2026, 11, 8, 0, 0, 5);          // just after midnight UTC

console.log("days");
check("UTC day", [utcDay(DAY1), utcDay(LATE), utcDay(DAY2)], ["2026-12-07", "2026-12-07", "2026-12-08"]);
check("next midnight UTC", new Date(nextUtcMidnight(DAY1)).toISOString(), "2026-12-08T00:00:00.000Z");
check("used today: an older day counts as nothing", [usedToday({ day: "2026-12-07", used: 9 }, DAY1), usedToday({ day: "2026-12-06", used: 9 }, DAY1), usedToday(undefined, DAY1)], [9, 0, 0]);

console.log("the store");
{
  const s = fakeStore();
  check("fresh: the whole allowance", await s.obj.take(DAY1, 20), 20);
  check("spend 12", await s.obj.spend(DAY1, 12, 20), { used: 12, left: 8, limit: 20 });
  check("8 left", await s.obj.take(DAY1, 20), 8);
  check("keeps only the day and a number", [...s.map.entries()], [["u", { day: "2026-12-07", used: 12 }]]);
  check("deletes itself an hour after the day ends", new Date(s.alarm()!).toISOString(), "2026-12-08T01:00:00.000Z");
  check("spend past the limit", await s.obj.spend(LATE, 10, 20), { used: 22, left: 0, limit: 20 });
  check("used up", await s.obj.take(LATE, 20), -1);
  check("midnight UTC: full again", await s.obj.take(DAY2, 20), 20);
  check("the new day starts from 0", await s.obj.spend(DAY2, 3, 20), { used: 3, left: 17, limit: 20 });
  await s.obj.alarm();
  check("alarm: nothing left behind", s.map.size, 0);
}

check("Plus: about 100 questions a day (1,000 neurons)", DAILY_NEURONS, 1000);
console.log("shared across Worker copies (the bug: each copy counted on its own)");
{
  const { ns } = fakeNamespace();
  const copyA = storeCounter((uid) => ns.get(ns.idFromName(uid)), memoryCounter());
  const copyB = storeCounter((uid) => ns.get(ns.idFromName(uid)), memoryCounter());
  await copyA.spend("111", DAY1, DAILY_NEURONS - 5);
  check("another copy sees the same count", await copyB.take("111", DAY1), 5);
  await copyB.spend("111", DAY1, 6);
  check("used up on both", [await copyA.take("111", DAY1), await copyB.take("111", DAY1)], [-1, -1]);
  check("another student is separate", await copyA.take("222", DAY1), DAILY_NEURONS);
  check("everyone back to full at midnight UTC", await copyB.take("111", DAY2), DAILY_NEURONS);
  // the old in-memory counter: what a second copy (or a restarted one) saw
  const oldA = memoryCounter(), oldB = memoryCounter();
  await oldA.spend("111", DAY1, 15);
  check("old counter: a fresh copy forgot it (shows why it reset)", await oldB.take("111", DAY1), DAILY_NEURONS);
}

console.log("a store that can't answer");
{
  const broken = { async take(): Promise<number> { throw new Error("overloaded"); }, async spend(): Promise<any> { throw new Error("overloaded"); } };
  const errs: string[] = []; const orig = console.error; console.error = (m: string) => { errs.push(m); };
  const c = storeCounter(() => broken, memoryCounter());
  const t = await c.take("111", DAY1), sp = await c.spend("111", DAY1, 4);
  console.error = orig;
  check("falls back to this copy's own count", [t, sp], [DAILY_NEURONS, { used: 4, left: DAILY_NEURONS - 4, limit: DAILY_NEURONS }]);
  check("logs the event name only", errs.every((e) => e === "ask_usage_unavailable"), true);
}

console.log("GET /ai/usage reads the shared store");
{
  const SECRET = "ask-usage-test-secret-0123456789abcdef";
  const U = "48151623";
  const { ns } = fakeNamespace();
  await ns.get(U).spend(Date.now(), 14, DAILY_NEURONS);
  const cookie = `${SESSION_COOKIE}=${await sealSession({ token: "t", tokenSecret: "s", key: "k", secret: "s", uid: U } as any, SECRET)}`;
  const env: any = { SESSION_SECRET: SECRET, FEATURES_ON: "ai-ask", SIGNIN_SCHOOLS: "district.schoology.com", ASK_USAGE: ns };
  const get = async (e: any) => {
    resetRateLimits();
    const res = await worker.fetch(new Request("https://api.averages.io/ai/usage", { headers: { Cookie: cookie, Origin: "https://app.averages.io" } }), e, { waitUntil() {}, passThroughOnException() {} } as any);
    return { status: res.status, data: await res.json().catch(() => null) as any };
  };
  const r = await get(env);
  check("left comes from the store", [r.status, r.data?.left, r.data?.limit], [200, DAILY_NEURONS - 14, DAILY_NEURONS]);
  const r2 = await get({ ...env, ASK_USAGE: undefined });
  check("no store bound (local): still answers", [r2.status, r2.data?.limit], [200, DAILY_NEURONS]);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
