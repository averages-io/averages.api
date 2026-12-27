// Class leaderboards (src/leaderboard.ts, leaderboardStore.ts, /leaderboard): the points, joining, the board, what
// each student is told, and that leaving, Incognito and Delete account delete it.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/leaderboard.test.ts
import worker from "../src/index.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { forgetAllReads } from "../src/schoology.ts";
import { sealSession, SESSION_COOKIE } from "../src/session.ts";
import { LeaderboardStore } from "../src/leaderboardStore.ts";
import { boardAnswer, gradePoints, gradeTotals, inTerm, monthEnds, onTimePoints, places, spanOf, STALE_MS, termEnds, withTotals, type Member } from "../src/leaderboard.ts";
import { FIRST, NAME_MAX, THINGS, validName } from "../src/leaderboardNames.ts";
import { adaptTerms } from "../src/terms.ts";
import { forgetSettled } from "../src/leaderboardRoutes.ts";
import { SANDBOX_KEY, SANDBOX_SECRET, REVIEW_UID } from "../src/reviewSandbox.ts";

let passed = 0, failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); } else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
const DAY = 86_400_000, HOUR = 3_600_000;

console.log("\npoints");
check("A +10, B +7, C +4, D +1, F 0, extra credit is an A", [100, 90, 89.4, 89.5, 80, 70, 60, 59, 0, 110].map((p) => gradePoints(p, 100)), [10, 10, 7, 10, 7, 4, 1, 0, 0, 10]);
{
  const due = Date.UTC(2026, 11, 10, 8, 0);
  const t = (created: number, draft = false) => ({ created, draft });
  check("on time +10, a day early +5", [onTimePoints([t(due - HOUR)], due)?.points, onTimePoints([t(due - DAY)], due)?.points], [10, 15]);
  check("late, a draft, or nothing: none", [onTimePoints([t(due + 2 * 60_000)], due), onTimePoints([t(due - DAY, true)], due), onTimePoints([], due)], [null, null, null]);
  check("within the due minute is on time", onTimePoints([t(due + 30_000)], due)?.points, 10);
  check("turned in three times: on time once, from the first one", onTimePoints([t(due - 3 * DAY), t(due - 2 * HOUR), t(due - HOUR)], due), { points: 15, at: due - 3 * DAY });
  check("turned in again after it's due: the same", onTimePoints([t(due - HOUR), t(due + DAY)], due)?.points, 10);
  check("first turned in late, then again: none", onTimePoints([t(due + HOUR), t(due + DAY)], due), null);
}

console.log("\nwhich month and term");
const NOW = Date.UTC(2026, 11, 15, 20, 0);
const info = new Map<string, any>([["1", { title: "Q1", start: "2026-08-20", end: "2026-10-30", parent: "3" }], ["2", { title: "Q2", start: "2026-11-02", end: "2027-01-22", parent: "3" }], ["3", { title: "Fall", start: "2026-08-20", end: "2027-01-22" }]]);
{
  const sp = spanOf({ grading_periods: [1, 2, 3] }, undefined, info, NOW, "America/Los_Angeles");
  check("the shortest term on today", [sp.month, sp.term, sp.title, [...sp.scope!]], ["2026-12", "p2", "Q2", ["p2"]]);
  check("the class's own terms, whatever the student's grades name", spanOf({ grading_periods: [3] }, { period: [{ period_id: "p2" }] }, info, NOW, "UTC").term, "p3");
  check("no terms: the school year, turning over in July", [spanOf({}, undefined, new Map(), NOW, "UTC").term, spanOf({}, undefined, new Map(), Date.UTC(2027, 4, 1), "UTC").term, spanOf({}, undefined, new Map(), Date.UTC(2027, 7, 1), "UTC").term], ["y2026", "y2026", "y2027"]);
  check("Schoology couldn't say: no answer, not the wrong term", [spanOf({ grading_periods: [1, 2] }, undefined, new Map([["1", info.get("1")]]), NOW, "UTC").term, spanOf({ grading_periods: [1, 2] }, undefined, new Map(), NOW, "UTC").term], ["", ""]);
  check("the only term counts, dates or not", spanOf({ grading_periods: [2] }, { period: [{ period_id: "p2", period_title: "Year" }] }, new Map(), NOW, "UTC"), { month: "2026-12", term: "p2", title: "Year", start: "", end: "", scope: {} });
  const flip = Date.UTC(2027, 0, 1), zones = ["America/Los_Angeles", "UTC", "Asia/Tokyo"], monthAt = (ms: number) => zones.map((z) => spanOf({}, undefined, new Map(), ms, z).month);
  check("a new month starts at 0:00 UTC on the 1st, wherever the school is", [monthAt(flip - 1), monthAt(flip)], [Array(3).fill("2026-12"), Array(3).fill("2027-01")]);
  check("when it's over: the next 0:00 UTC on a 1st", [monthEnds(NOW), monthEnds(flip - 1), monthEnds(flip)], [flip, flip, Date.UTC(2027, 1, 1)]);
  check("a grade posted in the last minute counts there, one at 0:00 in the new one", [flip - 60_000, flip].map((at) => gradeTotals({ period: [{ period_id: "p2", assignment: [{ assignment_id: 1, grade: 95, max_points: 100, timestamp: at / 1000 }] }] }, [], spanOf({}, undefined, new Map(), flip + 1, "America/Los_Angeles"), "America/Los_Angeles").month), [0, 10]);
  check("a term is over at midnight at the school, after its last day", [termEnds("2027-01-22", "America/Los_Angeles"), termEnds("2027-01-22", "UTC"), termEnds("", "UTC"), termEnds(undefined, "UTC")], [Date.UTC(2027, 0, 23, 8), Date.UTC(2027, 0, 23), null, null]);
  // the same terms, asked both ways: Automatic (the bundle's TERM) and the leaderboard
  const g = [{ section_id: "9", period: [{ period_id: "p1" }, { period_id: "p2" }, { period_id: "p3" }] }];
  const days = [[2026, 7, 1], [2026, 8, 5], [2026, 9, 30], [2026, 9, 31], [2026, 10, 2], [2026, 11, 15], [2027, 0, 22], [2027, 0, 25], [2027, 5, 1]].flatMap(([y, m, d]) => [0, 7, 9, 23].map((h) => Date.UTC(y, m, d, h)));
  check("the term is the one Automatic picks: before, during, between and after terms", days.filter((at) => zones.some((z) => spanOf({ grading_periods: [1, 2, 3] }, g[0], info, at, z).term !== adaptTerms(g, info, at, z).TERM)), []);
  const bare = new Map<string, any>([["1", { title: "Q1" }], ["2", { title: "Q2" }], ["4", { title: "Q3" }]]), graded = { section_id: "9", period: [{ period_id: "p1", assignment: [{ assignment_id: 1, timestamp: 1000 }] }, { period_id: "p2", assignment: [{ assignment_id: 2, timestamp: 2000 }] }, { period_id: "p4" }] };
  check("terms without dates: the newest grade's, as Automatic; no grades yet: no answer", [spanOf({ grading_periods: [1, 2, 4] }, graded, bare, NOW, "UTC").term, adaptTerms([graded], bare, NOW, "UTC").TERM, spanOf({ grading_periods: [1, 2, 4] }, undefined, bare, NOW, "UTC").term], ["p2", "p2", ""]);
  check("filed under the term, or on one of its days", [inTerm(sp, 2, null, "UTC"), inTerm(sp, 1, Date.UTC(2026, 8, 1), "UTC"), inTerm(sp, "", Date.UTC(2026, 10, 9), "UTC"), inTerm(sp, "0", Date.UTC(2026, 8, 9), "UTC"), inTerm(sp, 3, Date.UTC(2026, 11, 1), "UTC")], [true, false, true, false, true]);
  const s = (n: number) => Math.floor(n / 1000);
  const entry = { section_id: "9", period: [{ period_id: "p2", assignment: [
    { assignment_id: 1, grade: 95, max_points: 100, timestamp: s(Date.UTC(2026, 11, 3)) },
    { assignment_id: 2, grade: 82, max_points: 100, timestamp: s(Date.UTC(2026, 10, 20)) },
    { assignment_id: 3, grade: 30, max_points: 100, timestamp: s(Date.UTC(2026, 11, 4)) },
    { assignment_id: 4, grade: null, max_points: 100, timestamp: 0, exception: 1 },
    { assignment_id: 5, grade: 5, max_points: 0, timestamp: s(Date.UTC(2026, 11, 4)) }] },
    { period_id: "p1", assignment: [{ assignment_id: 6, grade: 10, max_points: 10, timestamp: s(Date.UTC(2026, 8, 5)) }] }] };
  check("grades: this month's A; this term's A and B; not last term's, excused or out-of-zero ones", gradeTotals(entry, [], sp, "America/Los_Angeles"), { month: 10, term: 17 });
}

console.log("\ntotals and places");
const mem = (name: string, points: number, o: Partial<Member> = {}): Member => ({ name, bg: "", plus: false, month: "2026-12", monthPoints: points, monthAt: 1, term: "p2", termPoints: points, termAt: 1, at: 1, ...o });
{
  const m = mem("Lucky Turtle", 20);
  check("a changed grade changes the total, up or down", withTotals(m, { month: "2026-12", term: "p2" }, { month: 17, term: 23 }, 9), { ...m, at: 9, monthPoints: 17, monthAt: 9, termPoints: 23, termAt: 9 });
  check("not everything could be read: only up", withTotals(m, { month: "2026-12", term: "p2" }, { month: 5, term: 40, partial: true }, 9), { ...m, at: 9, termPoints: 40, termAt: 9 });
  check("a new month starts over, the term goes on", withTotals(m, { month: "2027-01", term: "p2" }, { month: 5, term: 25 }, 9), { ...m, at: 9, month: "2027-01", monthPoints: 5, monthAt: 9, termPoints: 25, termAt: 9 });
  check("term unknown: left alone", withTotals(m, { month: "2026-12", term: "" }, { month: 30, term: 0 }, 9).termPoints, 20);
  const all = new Map(THINGS.slice(0, 14).map((t, i) => [`u${i}`, mem(`Lucky ${t}`, 100 - i)] as const));
  all.set("zero", mem("Zen Fox", 0)); all.set("old", mem("Zen Owl", 500, { month: "2026-11" }));
  const mine = places(all, "u12", "month", "2026-12");
  check("ten places and your own further down", [mine.length, mine.at(-1)], [11, { i: 13, name: `Lucky ${THINGS[12]}`, points: 88, me: true }]);
  check("someone on the board sees ten", places(all, "u3", "month", "2026-12").length, 10);
  check("no points this month: not on it", mine.some((r) => r.name === "Zen Fox" || r.name === "Zen Owl"), false);
  const tie = new Map([["a", mem("Zen Fox", 9, { monthAt: 5 })], ["b", mem("Zen Owl", 9, { monthAt: 2 })]]);
  check("a tie: whoever got there first", places(tie, "a", "month", "2026-12").map((r) => r.name), ["Zen Owl", "Zen Fox"]);
  const few = boardAnswer(new Map([["a", mem("Zen Fox", 9)]]), "b", { month: "2026-12", term: "p2" }, 5, THINGS);
  check("not joined and not open: how many, and what's free. No names", [few.joined, few.open, few.count, few.need, few.free.includes("Fox"), JSON.stringify(few).includes("Zen")], [false, false, 1, 5, false, false]);
  const bgs = new Map([["a", mem("Zen Fox", 9, { bg: "gym", plus: true })], ["b", mem("Zen Owl", 8, { bg: "bus", plus: false })]]);
  check("a background shows only with Plus", places(bgs, "a", "month", "2026-12").map((r) => r.bg ?? ""), ["gym", ""]);
}
check("names: from the lists, short enough", [validName("Lucky Turtle"), validName("Lucky"), validName("Mean Turtle"), validName("Lucky Turtle "), validName("Stealthy Pineapple"), validName(5)], [true, false, false, false, false, false]);
check("no repeats in the lists", [new Set(FIRST).size === FIRST.length, new Set(THINGS).size === THINGS.length], [true, true]);
check("every thing has a first word that fits", THINGS.every((t) => FIRST.some((f) => `${f} ${t}`.length <= NAME_MAX)), true);

/* ── Through the Worker, with a pretend Schoology and the real store over a pretend disk ── */
const SEC = "555";
const day = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const real = Date.now();
const state = { grade: 95, slow: false, revs: 1, sections: [{ id: SEC, grading_periods: [2] }] as any[], down: false, histories: 0 };
const dueSoon = real + 3 * DAY, duePast = real - 2 * HOUR;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
  if (url.hostname !== "api.schoology.com") throw new Error(`unexpected call: ${url}`);
  if (state.down) return json({}, 500);
  const p = url.pathname.replace(/^\/v1/, "");
  if (/^\/users\/me$/.test(p)) return json({ uid: "1", tz_name: "UTC" });
  if (/^\/users\/\d+\/sections$/.test(p)) return json({ section: state.sections });
  if (/^\/users\/\d+\/grades$/.test(p)) return json({ section: [{ section_id: SEC, period: [{ period_id: "p2", assignment: [{ assignment_id: 71, grade: state.grade, max_points: 100, timestamp: Math.floor(real / 1000) }] }] }] });
  if (p === `/sections/${SEC}/assignments`) return json({ assignment: [
    { id: 71, title: "A", type: "assignment", due: day(duePast), allow_dropbox: "1", grading_period: 2 },
    { id: 72, title: "B", type: "assignment", due: day(dueSoon), allow_dropbox: "1", grading_period: 2 },
    { id: 73, title: "Paper", type: "assignment", due: day(duePast), allow_dropbox: "0", grading_period: 2 },
    { id: 74, title: "No date", type: "assignment", due: "", allow_dropbox: "1", grading_period: 2 }] });
  const h = /^\/sections\/\d+\/submissions\/(\d+)\/(\d+)$/.exec(p);
  if (h && state.slow) return json({}, 500);
  if (h) { state.histories++; return h[2] === "1" ? json({ revision: Array.from({ length: state.revs }, (_, n) => ({ revision_id: n + 1, uid: Number(h[2]), created: Math.floor((h[1] === "71" ? duePast - HOUR : real) / 1000) + n * 60, draft: 0, late: 0 })) }) : json({}, 404); }
  if (p === "/gradingperiods/2") return json({ id: 2, title: "Fall", start: "2020-01-01", end: "2099-01-01" });
  throw new Error(`unexpected Schoology call: ${p}`);
}) as typeof fetch;

const DISKS = new Map<string, Map<string, any>>(), ALARMS = new Map<string, number>(), STORES = new Map<string, any>();
function store(name: string) {
  if (!STORES.has(name)) {
    const disk = new Map<string, any>(); DISKS.set(name, disk);
    const storage = {
      get: async (k: string) => structuredClone(disk.get(k)), put: async (k: string, v: any) => { disk.set(k, structuredClone(v)); }, delete: async (k: string) => disk.delete(k),
      deleteAll: async () => { disk.clear(); }, setAlarm: async (t: number) => { ALARMS.set(name, t); }, deleteAlarm: async () => { ALARMS.delete(name); },
      list: async ({ prefix }: { prefix: string }) => new Map([...disk].filter(([k]) => k.startsWith(prefix)).sort()),
    };
    STORES.set(name, new (LeaderboardStore as any)({ storage }, {}));
  }
  return STORES.get(name);
}
const LEADERBOARD: any = { jurisdiction(j: string) { if (j !== "us") throw new Error("not US"); return LEADERBOARD; }, idFromName: (n: string) => n, get: (n: string) => store(n) };
const KV = new Map<string, string>();
const SYNC: any = { jurisdiction() { return SYNC; }, idFromName: (n: string) => n, get: () => ({ getRecord: async (k: string) => KV.get(k) ?? null, putRecord: async (k: string, v: string) => { KV.set(k, v); }, deleteKey: async (k: string) => { KV.delete(k); }, deleteRecord: async () => { KV.clear(); } }) };
const SECRET = "leaderboard-test-secret";
const ENV: any = { SESSION_SECRET: SECRET, SYNC, LEADERBOARD };
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const cookieFor = async (uid: string, extra: any = {}) => `${SESSION_COOKIE}=${await sealSession({ token: "t" + uid, tokenSecret: "s", key: "k", secret: "s", uid, ...extra } as any, SECRET)}`;
async function req(uid: string, method: string, path: string, body?: unknown, o: { extra?: any; env?: any; origin?: string } = {}) {
  resetRateLimits(); forgetAllReads();
  const headers = new Headers({ "Content-Type": "application/json", Origin: o.origin ?? "https://app.averages.io", Cookie: await cookieFor(uid, o.extra) });
  const res = await worker.fetch(new Request(`https://api.averages.io${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), o.env ?? ENV, CTX);
  return { status: res.status, data: (await res.json().catch(() => null)) as any };
}
const B = `/leaderboard/${SEC}`;

console.log("\njoining");
{
  const before = await req("1", "GET", B);
  check("before joining: closed, nobody named", [before.status, before.data.joined, before.data.open, before.data.count, before.data.need], [200, false, false, 0, 5]);
  check("a class you aren't in: 403", [(await req("1", "GET", "/leaderboard/999")).status, (await req("1", "POST", "/leaderboard/999/join", { name: "Lucky Turtle" })).status], [403, 403]);
  check("not a class id: 400", (await req("1", "GET", "/leaderboard/abc")).status, 400);
  check("a made-up name only: 400", [(await req("1", "POST", `${B}/join`, { name: "Sam Rivera" })).status, (await req("1", "POST", `${B}/join`, {})).status], [400, 400]);
  check("from another site: refused", (await req("1", "POST", `${B}/join`, { name: "Lucky Turtle" }, { origin: "https://evil.example" })).status, 403);
  check("Incognito: 403", (await req("1", "GET", B, undefined, { extra: { inc: true } })).status, 403);
  check("syncing without joining: 409, and nothing is kept", [(await req("1", "POST", `${B}/sync`, {})).status, DISKS.get(`s:${SEC}`)?.size ?? 0], [409, 0]);
  const j = await req("1", "POST", `${B}/join`, { name: "Lucky Turtle" });
  // 71: on time +10 and an A +10. 72: three days early +15. No turn-in box or no due date: nothing
  check("joined with the points already earned (35)", [j.status, j.data.joined, j.data.open, j.data.count, j.data.me], [200, true, false, 1, { name: "Lucky Turtle", bg: "", month: 35, term: 35 }]);
  check("what's kept is the name and two totals, nothing they came from", Object.keys(DISKS.get(`s:${SEC}`)!.get("m:1")).sort(), ["at", "bg", "month", "monthAt", "monthPoints", "name", "plus", "term", "termAt", "termPoints"]);
  check("the points can't be sent by the app", (await req("1", "PUT", B, { points: 900 })).status, 400);
  check("an emoji someone has: 409", (await req("2", "POST", `${B}/join`, { name: "Happy Turtle" })).data, { error: "name_taken" });
  const names = ["Zen Fox", "Zen Owl", "Zen Crab"];
  for (let i = 0; i < 3; i++) await req(String(i + 2), "POST", `${B}/join`, { name: names[i] });
  check("four in: still closed, no names", [(await req("1", "GET", B)).data.open, JSON.stringify((await req("1", "GET", B)).data).includes("Zen")], [false, false]);
  await req("5", "POST", `${B}/join`, { name: "Zen Seal" });
  const open = (await req("2", "GET", B)).data;
  check("five in: open. Everyone but the first has the A only", open.month, [{ i: 1, name: "Lucky Turtle", points: 35 }, { i: 2, name: "Zen Fox", points: 10, me: true }, { i: 3, name: "Zen Owl", points: 10 }, { i: 4, name: "Zen Crab", points: 10 }, { i: 5, name: "Zen Seal", points: 10 }]);
  check("the term by name; no student ids anywhere", [open.termTitle, /"(uid|id)"/.test(JSON.stringify(open)), "count" in open], ["Fall", false, false]);
  const said = (await req("9", "GET", B)).data;
  check("when the month and the term are over, and no loose dates", [open.ends, "termEnd" in open], [[monthEnds(Date.now()), Date.UTC(2099, 0, 2)], false]);
  check("someone in the class who hasn't joined sees no names or points", [said.joined, said.open, "month" in said, JSON.stringify(said).includes("Zen")], [false, true, false, false]);
}

console.log("\nsyncing and changing");
{
  forgetSettled(); state.histories = 0;
  await req("1", "POST", `${B}/sync`, {}); const first = state.histories;
  await req("1", "POST", `${B}/sync`, {});
  check("something in and on time, or past due: settled after one look", state.histories - first, 0);
  forgetSettled(); state.revs = 3;
  check("turned in three times: the same points", (await req("1", "POST", `${B}/sync`, {})).data.me.month, 35);
  state.grade = 85;
  check("the grade went from an A to a B: +7 instead of +10, not both", (await req("1", "POST", `${B}/sync`, {})).data.me.month, 32);
  state.grade = 95;
  check("and back up", (await req("1", "POST", `${B}/sync`, {})).data.me.month, 35);
  forgetSettled(); state.slow = true;
  check("turn-ins couldn't be read: nothing is taken away", (await req("1", "POST", `${B}/sync`, {})).data.me.month, 35);
  state.slow = false;
  state.down = true;
  const bad = await req("1", "POST", `${B}/sync`, {});
  state.down = false;
  check("Schoology down: 502, points as they were", [bad.status, (await req("1", "GET", B)).data.me.month], [502, 35]);
  check("a new name", (await req("1", "PUT", B, { name: "Brave Turtle" })).data.me.name, "Brave Turtle");
  check("a taken one: 409", (await req("1", "PUT", B, { name: "Brave Fox" })).status, 409);
  check("a background (billing off: free)", (await req("1", "PUT", B, { bg: "gym" })).data.month[0], { i: 1, name: "Brave Turtle", points: 35, bg: "gym", me: true });
  check("one that doesn't exist: 400", (await req("1", "PUT", B, { bg: "url(x)" })).status, 400);
  const paid = { ...ENV, FEATURES_ON: "billing", STRIPE_SECRET_KEY: "sk_test_1234567890ab", STRIPE_WEBHOOK_SECRET: "whsec_1234567890ab", STRIPE_PRICE_LOOKUP_KEY: "p", BILLING: { jurisdiction() { return this; }, idFromName: (n: string) => n, get: () => ({ status: async () => ({ status: "none" }) }) } };
  check("billing on, no Plus: a background is refused, plain and names aren't", [(await req("1", "PUT", B, { bg: "bus" }, { env: paid })).data, (await req("1", "PUT", B, { bg: "" }, { env: paid })).status], [{ error: "plus_required" }, 200]);
  await req("1", "PUT", B, { bg: "gym" });
  check("Plus ended: the background stops showing", "bg" in (await req("1", "POST", `${B}/sync`, {}, { env: paid })).data.month[0], false);
  check("the switch off: nothing answers, but leaving does", [(await req("1", "GET", B, undefined, { env: { ...ENV, FEATURES_OFF: "leaderboard" } })).data, (await req("5", "DELETE", B, undefined, { env: { ...ENV, FEATURES_OFF: "leaderboard" } })).status], [{ error: "feature_off", feature: "leaderboard" }, 200]);
  check("back to four: closed again", (await req("1", "GET", B)).data.open, false);
}

console.log("\nwhat's kept, and deleting it");
{
  const ex = (await req("2", "GET", "/account/export")).data;
  check("it's in the download", ex.leaderboards, [{ classId: SEC, name: "Zen Fox", background: "", pointsThisMonth: 10, pointsThisTerm: 10 }]);
  check("switching to Incognito leaves every class", [(await req("2", "POST", "/account/incognito", {})).status, DISKS.get(`s:${SEC}`)!.has("m:2"), DISKS.get("u:2")!.size], [200, false, 0]);
  check("Delete account too", [(await req("3", "DELETE", "/account")).status, DISKS.get(`s:${SEC}`)!.has("m:3")], [200, false]);
  state.sections = [];
  check("Schoology says no classes at all: nothing is deleted on a guess", [(await req("4", "POST", `${B}/sync`, {})).status, DISKS.get(`s:${SEC}`)!.has("m:4")], [403, true]);
  state.sections = [{ id: "556", grading_periods: [2] }];
  check("dropped the class: off its board", [(await req("4", "POST", `${B}/sync`, {})).status, DISKS.get(`s:${SEC}`)!.has("m:4")], [403, false]);
  state.sections = [{ id: SEC, grading_periods: [2] }];
  const disk = DISKS.get(`s:${SEC}`)!, one = disk.get("m:1");
  check("the alarm is for whoever hasn't been updated longest", ALARMS.get(`s:${SEC}`), one.at + STALE_MS);
  disk.set("m:1", { ...one, at: Date.now() - STALE_MS - 1 });
  await store(`s:${SEC}`).alarm();
  check("6 months untouched (last year's class): gone, and the empty store with it", [disk.size, ALARMS.has(`s:${SEC}`)], [0, false]);
}

console.log("\nthe Averages.io school and the reviewer");
{
  const env = { ...ENV, AVERAGES_SCHOOL_IDS: "77" };
  await req("1", "POST", `${B}/join`, { name: "Lucky Turtle" });
  check("our own school's class opens with one", [(await req("1", "GET", B, undefined, { env, extra: { si: ["77"], sd: "app.schoology.com" } })).data.open, (await req("1", "GET", B, undefined, { env, extra: { si: ["78"], sd: "app.schoology.com" } })).data.open], [true, false]);
  const extra = { key: SANDBOX_KEY, secret: SANDBOX_SECRET };
  const r = await req(REVIEW_UID, "POST", "/leaderboard/7000000001/join", { name: "Lucky Turtle" }, { extra });
  check("the reviewer's pretend class has pretend classmates", [r.status, r.data?.open, r.data?.month?.length], [200, true, 10]);
  check("kept apart from real classes", [DISKS.has("s:7000000001"), DISKS.get("r:7000000001")!.size > 9], [false, true]);
  check("and is forgotten the same way", [(await req(REVIEW_UID, "POST", "/account/incognito", {}, { extra })).status, DISKS.get("r:7000000001")!.has(`m:${REVIEW_UID}`)], [200, false]);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
