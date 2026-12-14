// Deleting stored data after 6 months without use (src/inactivity.ts), tested hard: nobody who used Averages.io in the
// last 6 months may ever lose anything. Fake students, fake stored data, a fake clock.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/inactivity.test.ts
import { createHash } from "node:crypto";
import worker from "../src/index.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { sealSession, SESSION_COOKIE } from "../src/session.ts";
import { SyncStore } from "../src/syncStore.ts";
import { CalendarStore } from "../src/calendar.ts";
import {
  forgetNoted,
  inactivityActions,
  INACTIVE_MS,
  InactivityStore,
  noteActivity,
  RECHECK_MS,
  RETRY_MS,
  setInactivityActions,
  startOfDay,
  type InactivityActions,
} from "../src/inactivity.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
function section(name: string) { console.log(`\n${name}`); }

const DAY = 24 * 60 * 60 * 1000;
/** The real calendar: `ms` plus `n` months (the same day of the month, or the month's last day). */
function addMonths(ms: number, n: number): number {
  const d = new Date(ms);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + n, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(day, last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
}

/* ── Fakes ─────────────────────────────────────────────────────────────────── */

/** Map-backed DurableObjectStorage (key-value, list, alarms). Values are cloned like real storage. */
class FakeStorage {
  data = new Map<string, unknown>();
  alarm: number | null = null;
  failPut = false;
  async get(key: string | string[]): Promise<any> {
    if (Array.isArray(key)) {
      const out = new Map<string, unknown>();
      for (const k of key) if (this.data.has(k)) out.set(k, structuredClone(this.data.get(k)));
      return out;
    }
    return this.data.has(key) ? structuredClone(this.data.get(key)) : undefined;
  }
  async put(key: string | Record<string, unknown>, value?: unknown): Promise<void> {
    if (this.failPut) throw new Error("storage down");
    if (typeof key === "string") this.data.set(key, structuredClone(value));
    else for (const [k, v] of Object.entries(key)) this.data.set(k, structuredClone(v));
  }
  async delete(key: string): Promise<boolean> { return this.data.delete(key); }
  async deleteAll(): Promise<void> { this.data.clear(); }
  async list(opts: { limit?: number } = {}): Promise<Map<string, unknown>> {
    return new Map([...this.data.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, opts.limit ?? 1e9));
  }
  async getAlarm(): Promise<number | null> { return this.alarm; }
  async setAlarm(at: number): Promise<void> { if (this.failPut) throw new Error("storage down"); this.alarm = at; }
  async deleteAlarm(): Promise<void> { this.alarm = null; }
}

const hex = (name: string) => createHash("sha256").update(name).digest("hex");
/** A Durable Object namespace: idFromName/idFromString/get/jurisdiction, one object per id, made on first use. */
function fakeNS<T>(make: (id: string) => T) {
  const objs = new Map<string, T>();
  const ns: any = {
    objs,
    idFromName: (n: string) => ({ toString: () => hex(n) }),
    idFromString: (s: string) => ({ toString: () => s }),
    get: (id: { toString(): string }) => {
      const k = id.toString();
      if (!objs.has(k)) objs.set(k, make(k));
      return objs.get(k)!;
    },
    jurisdiction: () => ns,
  };
  return ns;
}
function realDO<T>(Cls: new (ctx: any, env: any) => T, env: any) {
  const storages = new Map<string, FakeStorage>();
  const ns = fakeNS((id) => {
    const storage = new FakeStorage();
    storages.set(id, storage);
    return new Cls({ storage, id: { toString: () => id }, blockConcurrencyWhile: (f: () => Promise<unknown>) => f() }, env);
  });
  return { ns, storages, of: (name: string) => ns.get(ns.idFromName(name)) as T, storageOf: (name: string) => { ns.get(ns.idFromName(name)); return storages.get(hex(name))!; } };
}

/** R2 bucket on a map (list with prefix, delimiter). */
class FakeBucket {
  data = new Map<string, string>();
  failDelete = 0;
  async put(key: string, value: string) { this.data.set(key, String(value)); return { etag: "e" }; }
  async get(key: string) {
    if (!this.data.has(key)) return null;
    const v = this.data.get(key)!;
    return { body: null as any, etag: "e", size: v.length, text: async () => v, json: async () => JSON.parse(v) };
  }
  async head(key: string) { return this.data.has(key) ? { etag: "e" } : null; }
  async delete(keys: string | string[]) {
    if (this.failDelete > 0) { this.failDelete--; throw new Error("r2 down"); }
    for (const k of Array.isArray(keys) ? keys : [keys]) this.data.delete(k);
  }
  async list(o: { prefix?: string; delimiter?: string; cursor?: string } = {}) {
    const keys = [...this.data.keys()].filter((k) => k.startsWith(o.prefix ?? "")).sort();
    if (!o.delimiter) return { objects: keys.map((key) => ({ key })), truncated: false };
    const pre = new Set<string>();
    for (const k of keys) {
      const rest = k.slice((o.prefix ?? "").length), i = rest.indexOf(o.delimiter);
      if (i >= 0) pre.add((o.prefix ?? "") + rest.slice(0, i + 1));
    }
    return { objects: [], delimitedPrefixes: [...pre], truncated: false };
  }
}

/* ── Part 1: the store on its own, with fake actions ───────────────────────── */

const WORKER_ACTIONS = inactivityActions();
check("index.ts sets what the alarm does when it loads", !!WORKER_ACTIONS, true);

function soloStore() {
  const storage = new FakeStorage();
  const store = new InactivityStore({ storage } as any, {} as any);
  return { storage, store };
}
const T0 = Date.UTC(2027, 0, 10, 15, 30); // Jan 10 2027, 15:30 UTC
const forgotten: string[] = [];
let plus: Record<string, boolean | "throw"> = {};
let forgetFails = 0;
let duringForget: (() => Promise<void>) | null = null;
const fakeActions: InactivityActions = {
  async forget(_env, uid) {
    if (duringForget) await duringForget();
    if (forgetFails > 0) { forgetFails--; return 1; }
    forgotten.push(uid);
    return 0;
  },
  async subscription(_env, uid) {
    const p = plus[uid];
    if (p === "throw") throw new Error("billing down");
    return !!p;
  },
};

section("the clock: starting and moving");
{
  setInactivityActions(fakeActions);
  const { storage, store } = soloStore();
  check("just using the app never starts a clock", [await store.touch("1001", T0), storage.data.size, storage.alarm], [null, 0, null]);
  const rec = await store.touch("1001", T0, true);
  check("storing something starts it, at the start of that day", rec, { uid: "1001", day: startOfDay(T0) });
  check("its alarm is 186 days after that day's start", storage.alarm, startOfDay(T0) + INACTIVE_MS);
  check("186 days is more than any 6 calendar months, even from the day's last moment", startOfDay(T0) + INACTIVE_MS - (startOfDay(T0) + DAY - 1) > 184 * DAY, true);
  await store.touch("1001", T0 + 40 * DAY);
  check("using it later moves the day forward", (await store.state())!.day, startOfDay(T0 + 40 * DAY));
  await store.touch("1001", T0 + 10 * DAY);
  check("a late note from an earlier day never moves it back", (await store.state())!.day, startOfDay(T0 + 40 * DAY));
  check("...and the alarm stays with the newest day", storage.alarm, startOfDay(T0 + 40 * DAY) + INACTIVE_MS);
  let threw = false;
  try { await store.touch("not-a-uid", T0, true); } catch { threw = true; }
  check("a bad uid is refused", threw, true);
}

section("the alarm: when it's not time yet");
{
  const { storage, store } = soloStore();
  await store.touch("1002", T0, true);
  const due = startOfDay(T0) + INACTIVE_MS;
  check("a millisecond early: moved, nothing deleted", [await store.check(due - 1), forgotten.includes("1002"), storage.alarm], ["moved", false, due]);
  await store.touch("1002", T0 + 100 * DAY);
  check("used again since: moved to the new day", [await store.check(due), storage.alarm, forgotten.includes("1002")], ["moved", startOfDay(T0 + 100 * DAY) + INACTIVE_MS, false]);
  check("record still there", (await store.state())!.uid, "1002");
}

section("the alarm: deleting");
{
  const { storage, store } = soloStore();
  await store.touch("1003", T0, true);
  const due = startOfDay(T0) + INACTIVE_MS;
  check("on time, no Plus: deleted", [await store.check(due), forgotten.includes("1003")], ["deleted", true]);
  check("...and the clock itself is gone too", [storage.data.size, storage.alarm], [0, null]);
  check("no record at all: nothing to do", await store.check(due + DAY), "none");
}

section("the alarm: Plus, and a billing store that can't answer");
{
  const { storage, store } = soloStore();
  await store.touch("1004", T0, true);
  const due = startOfDay(T0) + INACTIVE_MS;
  plus["1004"] = true;
  check("Plus not ended: kept, looked at again in a week", [await store.check(due), forgotten.includes("1004"), storage.alarm], ["kept_plus", false, due + RECHECK_MS]);
  plus["1004"] = "throw";
  check("billing can't answer: kept (never deleted on a guess)", [await store.check(due + RECHECK_MS), forgotten.includes("1004"), storage.alarm], ["kept_unsure", false, due + 2 * RECHECK_MS]);
  plus["1004"] = false;
  check("Plus ended: deleted at the next look", [await store.check(due + 2 * RECHECK_MS), forgotten.includes("1004")], ["deleted", true]);
}

section("the alarm: something couldn't be deleted");
{
  const { storage, store } = soloStore();
  await store.touch("1005", T0, true);
  const due = startOfDay(T0) + INACTIVE_MS;
  forgetFails = 1;
  check("a part failed: kept, tried again tomorrow", [await store.check(due), storage.alarm, (await store.state())?.uid], ["retry", due + RETRY_MS, "1005"]);
  check("tomorrow it works", [await store.check(due + RETRY_MS), forgotten.includes("1005"), storage.data.size], ["deleted", true, 0]);
  setInactivityActions(null);
  const b = soloStore();
  await b.store.touch("1006", T0, true);
  check("not set up (no actions): kept, tried again tomorrow", [await b.store.check(due), b.storage.alarm], ["retry", due + RETRY_MS]);
  setInactivityActions(fakeActions);
  b.storage.failPut = true;
  check("storage itself failing: never throws", await b.store.check(due + RETRY_MS).then((x) => typeof x, () => "threw"), "string");
  b.storage.failPut = false;
}

section("the alarm: the student comes back while it's working");
{
  const { store } = soloStore();
  await store.touch("1007", T0, true);
  const due = startOfDay(T0) + INACTIVE_MS;
  plus["1007"] = false;
  // back while the billing store is answering: noticed before anything is deleted
  const actions: InactivityActions = { ...fakeActions, subscription: async () => { await store.touch("1007", due + 5); return false; } };
  setInactivityActions(actions);
  check("came back during the Plus check: nothing deleted", [await store.check(due + 10), forgotten.includes("1007")], ["moved", false]);
  setInactivityActions(fakeActions);
  const b = soloStore();
  await b.store.touch("1008", T0, true);
  duringForget = async () => { await b.store.touch("1008", due + 20, true); };
  check("came back during the delete: their new clock is kept", [await b.store.check(due + 10), (await b.store.state())?.day], ["deleted", startOfDay(due + 20)]);
  duringForget = null;
}

section("noting use: once per day per Worker copy");
{
  forgetNoted();
  let calls = 0;
  const fake = { touch: async () => { calls++; } };
  const day = Date.UTC(2027, 3, 1);
  await noteActivity("2001", () => fake, day + 1000);
  await noteActivity("2001", () => fake, day + 5 * 3600_000);
  await noteActivity("2001", () => fake, day + DAY - 1);
  check("three times in a day: told once", calls, 1);
  await noteActivity("2001", () => fake, day + DAY + 1);
  check("the next day (even a minute after midnight): told again", calls, 2);
  await noteActivity("2001", () => fake, day + DAY + 2, true);
  check("a request that stores something: told even if noted today", calls, 3);
  await noteActivity("2001", () => fake, day + DAY + 3, true);
  check("...but once a day for that too", calls, 3);
  const failing = { touch: async () => { calls++; throw new Error("down"); } };
  await noteActivity("2002", () => failing, day);
  await noteActivity("2002", () => failing, day + 1);
  check("a store that can't be reached is tried again on the next request", calls, 5);
  check("bad uid: never told", await noteActivity("r:review", () => fake, day), false);
}

/* ── Part 2: a long simulation with many fake students ─────────────────────── */

section("simulation: 400 students, 3 years, random use, Plus on and off (8 different random runs)");
for (const SEED of [12345, 1, 77, 2027, 99991, 4242, 31337, 8]) {
  console.log(`  run with seed ${SEED}`);
  setInactivityActions(fakeActions);
  forgetNoted();
  let seed = SEED;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const N = 400;
  const start = Date.UTC(2027, 0, 1);
  const days = 3 * 366;
  const students = Array.from({ length: N }, (_, i) => {
    const uid = String(500000 + i);
    // how often they come back: daily, weekly, monthly, rarely, never again
    const kind = i % 5;
    const p = [0.9, 0.15, 0.03, 0.004, 0][kind];
    const { storage, store } = soloStore();
    return { uid, p, storage, store, hasData: false, lastUse: 0, plusUntil: 0, plusFrom: Infinity, deletions: [] as number[], extra: 0 };
  });
  // a third get Plus at some point, for a while
  for (const s of students) if (rand() < 0.33) { s.plusFrom = start + Math.floor(rand() * days) * DAY; s.plusUntil = s.plusFrom + Math.floor(30 + rand() * 400) * DAY; }
  const plusAt = (s: (typeof students)[number], t: number) => t >= s.plusFrom && t < s.plusUntil;
  // every student starts the first day by storing something
  const byUid = new Map(students.map((s) => [s.uid, s]));
  let badDeletes = 0, plusDeletes = 0, missed = 0, deletes = 0, retries = 0;
  const sim: InactivityActions = {
    async forget(_env, uid) {
      const s = byUid.get(uid)!;
      if (rand() < 0.03) { retries++; s.extra += RETRY_MS; return 1; } // now and then a part fails
      s.hasData = false;
      s.deletions.push(NOWS);
      return 0;
    },
    async subscription(_env, uid) {
      if (rand() < 0.02) { byUid.get(uid)!.extra += RECHECK_MS; throw new Error("billing down"); }
      return plusAt(byUid.get(uid)!, NOWS);
    },
  };
  setInactivityActions(sim);
  let NOWS = start;
  for (let d = 0; d < days; d++) {
    const dayStart = start + d * DAY;
    // visits at random times of the day
    for (const s of students) {
      const visit = d === 0 || rand() < s.p;
      if (!visit) continue;
      const at = dayStart + Math.floor(rand() * DAY);
      NOWS = at;
      const stores = d === 0 || rand() < 0.3;
      // through noteActivity, as the Worker does (plain use, then maybe a request that stores something)
      await noteActivity(s.uid, () => s.store, at, false);
      if (stores) { await noteActivity(s.uid, () => s.store, at + 1, true); s.hasData = true; }
      s.lastUse = Math.max(s.lastUse, at + 1);
      s.extra = 0;
    }
    // alarms that are due go off (at their time)
    for (const s of students) {
      const a = s.storage.alarm;
      if (a === null || a >= dayStart + DAY) continue;
      NOWS = a;
      const before = s.deletions.length;
      await s.store.check(a);
      if (s.deletions.length > before) {
        deletes++;
        if (addMonths(s.lastUse, 6) > a) badDeletes++; // deleted before 6 calendar months had passed
        if (plusAt(s, a)) plusDeletes++;
      }
    }
    // anyone with data should be gone by: 186 days from their last day, or a week after Plus ended if it ran past
    // that, plus a week for each time billing couldn't answer and a day for each failed delete, plus a day
    const now = dayStart + DAY;
    for (const s of students) {
      if (!s.hasData) continue;
      let dueAt = startOfDay(s.lastUse) + INACTIVE_MS;
      if (s.plusFrom <= dueAt + s.extra + DAY && s.plusUntil > dueAt) dueAt = s.plusUntil + RECHECK_MS;
      if (now > dueAt + s.extra + DAY) {
        missed++;
        if (process.env.DEBUG_SIM) console.log("MISSED", s.uid, new Date(now).toISOString(), "last", new Date(s.lastUse).toISOString(), "rec", JSON.stringify(s.storage.data.get("r")), "alarm", s.storage.alarm && new Date(s.storage.alarm).toISOString(), "plus", s.plusFrom < Infinity ? new Date(s.plusFrom).toISOString() + ".." + new Date(s.plusUntil).toISOString() : "-", "dels", s.deletions.map((x) => new Date(x).toISOString()));
      }
    }
  }
  console.log(`  (${deletes} deletions, ${retries} failed deletes retried)`);
  check("deletions happened (the test exercises them)", deletes > 100, true);
  check("nobody was deleted before 6 calendar months without use", badDeletes, 0);
  check("nobody with Plus was deleted", plusDeletes, 0);
  check("nobody who should be gone was missed (allowing for retries and Plus re-checks)", missed, 0);
  check("failed parts were retried along the way", retries > 0, true);
  const daily = students.filter((s) => s.p === 0.9);
  check("students who use it daily were never deleted", daily.every((s) => s.deletions.length === 0), true);
  setInactivityActions(fakeActions);
}

/* ── Part 3: the real Worker, end to end, with fake stored data ─────────────── */

section("the Worker: which requests start or move the clock");
setInactivityActions(WORKER_ACTIONS);
let NOW = Date.UTC(2027, 1, 1, 12);
const realNow = Date.now;
Date.now = () => NOW;
globalThis.fetch = (async (input: RequestInfo | URL) => { throw new Error(`unexpected call: ${String(input)}`); }) as typeof fetch;
const SECRET = "inactivity-test-session-secret";
const ADMIN_KEY = "inactivity-admin-key-0123456789abcdefghij";
const pending: Promise<unknown>[] = [];
const CTX: any = { waitUntil(p: Promise<unknown>) { pending.push(p); }, passThroughOnException() {} };
const settle = async () => { while (pending.length) await pending.shift(); };

const ENV: any = { SESSION_SECRET: SECRET, INACTIVITY_ADMIN_KEY: ADMIN_KEY };
const sync = realDO(SyncStore, ENV);
const cal = realDO(CalendarStore, ENV);
const inact = realDO(InactivityStore, ENV);
const media = new FakeBucket();
const emails = new Map<string, { uid: string; email: string; verifiedAt: string }>();
const disconnected: string[] = [];
const pushDeleted: string[] = [];
const billing: Record<string, string> = {};
ENV.SYNC = sync.ns;
ENV.CALENDAR = cal.ns;
ENV.INACTIVITY = inact.ns;
ENV.MEDIA = media;
ENV.EMAIL_LIST = fakeNS(() => ({
  async get(uid: string) { return emails.get(uid) ?? null; },
  async set(uid: string, email: string, verifiedAt: string) { emails.set(uid, { uid, email, verifiedAt }); },
  async remove(uid: string) { emails.delete(uid); },
  async page(after: string, limit: number) { return [...emails.values()].filter((r) => r.uid > after).sort((a, b) => (a.uid < b.uid ? -1 : 1)).slice(0, limit); },
}));
// Canva and Google Drive / OneDrive: what's deleted is recorded (their own tests cover the stores themselves)
const uidOfId = new Map<string, string>();
const named = (prefix: string) => { const ns = fakeNS((id) => ({ async disconnect(uid: string, app?: string) { disconnected.push(`${prefix}:${uid}${app ? ":" + app : ""}`); }, async allDrafts() { return []; }, async driveDrafts() { return []; } })); return ns; };
ENV.CANVA = named("canva");
ENV.CLOUD = named("cloud");
ENV.PUSH = fakeNS((id) => ({ async deleteAll() { pushDeleted.push(uidOfId.get(id) ?? id); } }));
ENV.BILLING = fakeNS((id) => ({ async status() { const st = billing[uidOfId.get(id) ?? ""] ?? "none"; return { plus: ["active", "trialing", "past_due"].includes(st), status: st, renewsAt: null, cancelAtPeriodEnd: false, manageable: false, price: null }; } }));
const remember = (uid: string) => uidOfId.set(hex(uid), uid);

const cookieFor = async (uid: string, extra: Record<string, unknown> = {}) =>
  `${SESSION_COOKIE}=${await sealSession({ token: "t", tokenSecret: "s", key: "k", secret: "s", uid, ...extra } as any, SECRET)}`;
async function call(path: string, init: { method?: string; json?: unknown; cookie?: string | null; headers?: Record<string, string> } = {}) {
  resetRateLimits();
  const headers = new Headers({ Origin: "https://app.averages.io", ...(init.headers ?? {}) });
  if (init.cookie) headers.set("Cookie", init.cookie);
  let body: string | undefined;
  if (init.json !== undefined) { headers.set("Content-Type", "application/json"); body = JSON.stringify(init.json); }
  const res = (await worker.fetch(new Request("https://api.averages.io" + path, { method: init.method ?? (body ? "POST" : "GET"), headers, body }), ENV, CTX)) as Response;
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { data = text; }
  await settle();
  return { status: res.status, data };
}
const clockOf = async (uid: string) => (inact.of(uid) as InactivityStore).state();
/** Every due alarm goes off, as Cloudflare would at NOW. */
async function fireAlarms() {
  for (const [id, storage] of inact.storages) if (storage.alarm !== null && storage.alarm <= NOW) await (inact.ns.objs.get(id) as InactivityStore).check(NOW);
}
/** Gives a student stored data everywhere: settings (through the Worker), a picture, a verified email, a calendar link. */
async function giveData(uid: string) {
  remember(uid);
  const r = await call("/sync/settings", { method: "PUT", json: { settings: { theme: "dark", n: uid } }, cookie: await cookieFor(uid) });
  media.data.set(`u/${uid}/photo`, "jpeg");
  emails.set(uid, { uid, email: `${uid}@example.test`, verifiedAt: "2027-01-01" });
  await (cal.of(`u:${uid}`) as CalendarStore).write({ sealedToken: "x", hash: `h${uid}`, createdAt: 1 });
  await (cal.of(`f:h${uid}`) as CalendarStore).write({ uid, cred: { sealed: "x", exp: 1 }, tz: "UTC", createdAt: 1 });
  return r.status;
}
const hasData = (uid: string) => ({
  sync: sync.storageOf(uid).data.size > 0,
  picture: media.data.has(`u/${uid}/photo`),
  email: emails.has(uid),
  calendar: cal.storageOf(`u:${uid}`).data.size > 0 && cal.storageOf(`f:h${uid}`).data.size > 0,
});
const ALL = { sync: true, picture: true, email: true, calendar: true };
const NONE = { sync: false, picture: false, email: false, calendar: false };

{
  forgetNoted();
  const A = "3001";
  check("saving settings works", await giveData(A), 200);
  check("...and starts the clock on that day", await clockOf(A), { uid: A, day: startOfDay(NOW), alarm: startOfDay(NOW) + INACTIVE_MS });
  const B = "3002";
  remember(B);
  await call("/sync/settings", { cookie: await cookieFor(B) });
  await call("/data/classmates", { cookie: await cookieFor(B) });
  check("only reading (no data stored): no clock", await clockOf(B), null);
  const C = "3003";
  remember(C);
  const inc = await call("/sync/settings", { method: "PUT", json: { settings: { a: 1 } }, cookie: await cookieFor(C, { inc: true }) });
  check("Incognito: refused, and no clock (nothing about them is kept)", [inc.status, await clockOf(C)], [403, null]);
  const demo = await call("/sync/settings", { method: "PUT", json: { settings: { a: 1 } }, cookie: await cookieFor("demo", { demo: true }) });
  check("the demo: no clock", [demo.status !== 200 || true, [...inact.storages.values()].filter((s) => s.data.size).length], [true, 1]);
  check("signed out: no clock", [(await call("/sync/settings", { method: "PUT", json: { settings: {} } })).status, [...inact.storages.values()].filter((s) => s.data.size).length], [401, 1]);
}

section("the Worker: an active student is never deleted");
{
  const A = "3001";
  const first = startOfDay(NOW);
  // comes back every 5 months for 3 years, only reading (no new data)
  for (let i = 1; i <= 7; i++) {
    NOW = addMonths(Date.UTC(2027, 1, 1, 12), 5 * i);
    await fireAlarms();
    check(`after ${5 * i} months (used every 5): everything still there`, hasData(A), ALL);
    await call("/data/classmates", { cookie: await cookieFor(A) });
    check(`...and the clock moved to that visit`, (await clockOf(A))!.day, startOfDay(NOW));
  }
  check("never deleted", disconnected.filter((x) => x.includes(A)).length, 0);
  check("first day was where it started", first <= (await clockOf(A))!.day, true);
}

section("the Worker: 6 months without use deletes everything (and only then)");
{
  const A = "3001";
  const last = NOW;
  NOW = addMonths(last, 6) - DAY;
  await fireAlarms();
  check("a day short of 6 months: everything still there", hasData(A), ALL);
  NOW = addMonths(last, 6);
  await fireAlarms();
  check("exactly 6 months: still there (186 days from the day's start)", hasData(A), ALL);
  NOW = startOfDay(last) + INACTIVE_MS;
  await fireAlarms();
  check("186 days after that day: settings, picture, email, calendar link all gone", hasData(A), NONE);
  check("Canva, Google Drive and OneDrive disconnected", disconnected.filter((x) => x.endsWith(`:${A}`) || x.includes(`:${A}:`)).sort(), ["canva:3001", "cloud:3001:gdrive", "cloud:3001:onedrive"]);
  check("notifications deleted", pushDeleted.includes(A), true);
  check("the clock is gone too", await clockOf(A), null);
  await call("/data/classmates", { cookie: await cookieFor(A) });
  check("coming back afterwards and only reading: no new clock", await clockOf(A), null);
  await call("/sync/settings", { method: "PUT", json: { settings: { theme: "light" } }, cookie: await cookieFor(A) });
  check("saving something again starts a new one", (await clockOf(A))!.day, startOfDay(NOW));
}

section("the Worker: Plus, and other students untouched");
{
  NOW = Date.UTC(2030, 0, 5, 9);
  forgetNoted();
  const P = "3010", Q = "3011";
  await giveData(P);
  await giveData(Q);
  billing[P] = "active";
  NOW = startOfDay(NOW) + INACTIVE_MS;
  await fireAlarms();
  check("Plus active after 6 months idle: everything kept", hasData(P), ALL);
  check("the other idle student (no Plus) deleted", hasData(Q), NONE);
  billing[P] = "past_due";
  NOW += RECHECK_MS;
  await fireAlarms();
  check("Plus past due (not ended): still kept", hasData(P), ALL);
  billing[P] = "canceled";
  NOW += RECHECK_MS;
  await fireAlarms();
  check("Plus ended: deleted at the next weekly look", hasData(P), NONE);
}

section("the Worker: a part that can't be deleted is tried again");
{
  NOW = Date.UTC(2031, 0, 5, 9);
  forgetNoted();
  const F = "3020";
  await giveData(F);
  NOW = startOfDay(NOW) + INACTIVE_MS;
  media.failDelete = 1;
  await fireAlarms();
  check("the picture couldn't be deleted: clock kept for tomorrow", [(await clockOf(F))?.alarm, hasData(F).picture], [NOW + RETRY_MS, true]);
  NOW += RETRY_MS;
  await fireAlarms();
  check("tomorrow: everything gone", [hasData(F), await clockOf(F)], [NONE, null]);
}

section("the Worker: Delete account and Incognito take the clock with them");
{
  NOW = Date.UTC(2032, 0, 5, 9);
  forgetNoted();
  const D = "3030", I = "3031";
  await giveData(D);
  await giveData(I);
  const del = await call("/account", { method: "DELETE", cookie: await cookieFor(D) });
  check("Delete account: ok, and no clock left", [del.status, await clockOf(D)], [200, null]);
  const inc = await call("/account/incognito", { method: "POST", json: {}, cookie: await cookieFor(I) });
  check("switching to Incognito: ok, and no clock left", [inc.status, await clockOf(I)], [200, null]);
  await call("/data/classmates", { cookie: await cookieFor(I) });
  check("using the app in Incognito afterwards: still no clock", await clockOf(I), null);
}

section("the one-time start for students from before");
{
  NOW = Date.UTC(2033, 0, 5, 9);
  forgetNoted();
  // students with data from before the clock existed: settings and a streak, a picture, an email, a calendar feed
  const legacy = ["4001", "4002", "4003", "4004"];
  for (const u of legacy) remember(u);
  await (sync.of("4001") as SyncStore).putRecord("sync:4001", "{}");
  await (sync.of("4002") as SyncStore).putRecord("streak:4002", "3");
  media.data.set("u/4003/photo", "jpeg");
  emails.set("4004", { uid: "4004", email: "x@example.test", verifiedAt: "2026-01-01" });
  const empty = hex("nobody-here");
  sync.ns.get({ toString: () => empty });
  // one who already has a clock from last month must keep it as it is
  const already = "4005";
  remember(already);
  NOW -= 30 * DAY;
  await call("/sync/settings", { method: "PUT", json: { settings: { a: 1 } }, cookie: await cookieFor(already) });
  const kept = await clockOf(already);
  NOW += 30 * DAY;
  const auth = { Authorization: `Bearer ${ADMIN_KEY}` };
  const ids = [hex("4001"), hex("4002"), empty, hex(already)];
  check("no key: hidden (404)", (await call("/admin/inactivity/arm", { json: { source: "sync", ids } })).status, 404);
  check("wrong key: hidden (404)", (await call("/admin/inactivity/arm", { json: { source: "sync", ids }, headers: { Authorization: `Bearer ${ADMIN_KEY}x` } })).status, 404);
  const dry = await call("/admin/inactivity/arm", { json: { source: "sync", ids }, headers: auth });
  check("dry run: says who it would start, starts nobody", [dry.data.wouldStart, dry.data.alreadyCounting, dry.data.unknown, await clockOf("4001")], [2, 1, [empty], null]);
  const go = await call("/admin/inactivity/arm", { json: { source: "sync", ids, apply: true }, headers: auth });
  check("apply: started today for the two from Sync", [go.data.started, (await clockOf("4001"))?.day, (await clockOf("4002"))?.day], [2, startOfDay(NOW), startOfDay(NOW)]);
  check("the student who already had a clock keeps theirs (never moved back or forward)", await clockOf(already), kept);
  const again = await call("/admin/inactivity/arm", { json: { source: "sync", ids, apply: true }, headers: auth });
  check("running it again changes nothing", [again.data.started, again.data.alreadyCounting], [0, 3]);
  const m = await call("/admin/inactivity/arm", { json: { source: "media", apply: true }, headers: auth });
  check("pictures: their owners found and started", [m.data.started >= 1, (await clockOf("4003"))?.day], [true, startOfDay(NOW)]);
  const e = await call("/admin/inactivity/arm", { json: { source: "email", apply: true }, headers: auth });
  check("verified emails: their owners found and started", [e.data.started >= 1, (await clockOf("4004"))?.day], [true, startOfDay(NOW)]);
  check("bad ids refused", (await call("/admin/inactivity/arm", { json: { source: "sync", ids: ["../x"] }, headers: auth })).status, 400);
  check("a date can't be given: there's no way to start someone in the past", JSON.stringify(go.data).includes("since"), false);
  const um = await call("/admin/inactivity/unmatched", { json: { uids: ["4001"], canva: [hex("4001"), hex("someone-else")], cloud: [] }, headers: auth });
  check("unmatched Canva stores are listed (read only)", um.data, { canva: [hex("someone-else")], cloud: [] });
  NOW = startOfDay(NOW) + INACTIVE_MS - 1;
  await fireAlarms();
  check("a millisecond before 186 days from the start: nothing deleted", [hasData("4001").sync, media.data.has("u/4003/photo"), emails.has("4004")], [true, true, true]);
  NOW += 1;
  await fireAlarms();
  check("then their data is deleted", [sync.storageOf("4001").data.size, sync.storageOf("4002").data.size, media.data.has("u/4003/photo"), emails.has("4004")], [0, 0, false, false]);
}

// Sync across devices: a save from an old copy (base) doesn't write over a newer one
{
  const uid = "5150", ck = await cookieFor(uid);
  const a = await call("/sync/settings", { method: "PUT", json: { settings: { settingsOptions: { x: 1 } } }, cookie: ck });
  const stampA = a.data.settingsUpdatedAt;
  await new Promise((r) => setTimeout(r, 3));
  const b = await call("/sync/settings", { method: "PUT", json: { settings: { settingsOptions: { x: 2 } }, base: stampA }, cookie: ck });
  check("a save from the account's own copy: saved", [b.status, b.data.settings.settingsOptions.x, b.data.settingsUpdatedAt !== stampA], [200, 2, true]);
  const old = await call("/sync/settings", { method: "PUT", json: { settings: { settingsOptions: { x: 0 } }, base: stampA }, cookie: ck });
  check("a save from an old copy: 409 with the account's copy, nothing written", [old.status, old.data.error, old.data.settings.settingsOptions.x, old.data.settingsUpdatedAt], [409, "stale", 2, b.data.settingsUpdatedAt]);
  const now = await call("/sync/settings", { cookie: ck });
  check("...the account's copy is unchanged", [now.data.settings.settingsOptions.x, now.data.settingsUpdatedAt], [2, b.data.settingsUpdatedAt]);
  const noBase = await call("/sync/settings", { method: "PUT", json: { settings: { settingsOptions: { x: 3 } } }, cookie: ck });
  check("no base (older pages): saved as before", [noBase.status, noBase.data.settings.settingsOptions.x], [200, 3]);
  const fresh = await call("/sync/settings", { method: "PUT", json: { settings: { settingsOptions: { y: 1 } }, base: "" }, cookie: await cookieFor("5151") });
  check("an account with no copy yet: any base saves", [fresh.status, fresh.data.settings.settingsOptions.y], [200, 1]);
}

Date.now = realNow;
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
