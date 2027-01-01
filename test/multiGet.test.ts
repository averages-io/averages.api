// Reads a request makes together go to Schoology as one Multi-Get (src/schoology.ts).
import { GROUP_SIZE, RATE_LIMIT_WAITS_MS, SchoologyError, schoologyGet } from "../src/schoology.ts";
import { newTiming, runTimed } from "../src/timing.ts";

let passed = 0, failed = 0;
function check(name: string, a: unknown, e: unknown) {
  const A = JSON.stringify(a), E = JSON.stringify(e);
  if (A === E) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${E}\n        actual:   ${A}`); }
}
RATE_LIMIT_WAITS_MS.splice(0, RATE_LIMIT_WAITS_MS.length, 5, 5, 5);

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
let groups: string[][] = [], singles: string[] = [];
let group: (paths: string[]) => Response;
const good = (paths: string[]) => json({ response: paths.map((p) => ({ location: `https://api.schoology.com${p}`, response_code: 200, body: { from: "group", p } })) }, 207);
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (url.pathname === "/v1/multiget") {
    const paths = JSON.parse(String(init?.body)).request as string[];
    groups.push(paths);
    return group(paths);
  }
  singles.push(url.pathname + url.search);
  return json({ from: "single", p: url.pathname + url.search });
}) as typeof fetch;

const CREDS = { key: "k", secret: "s", token: "t", tokenSecret: "ts" };
const ask = (paths: string[], query = {}, creds: any = CREDS) => {
  groups = []; singles = [];
  return runTimed(newTiming(), () => Promise.all(paths.map((p) => schoologyGet<any>(p, creds, query).catch((e) => e))));
};
const each = (n: number, kind: string) => Array.from({ length: n }, (_, i) => `/sections/${100 + i}/${kind}`);

group = good;
let got = await ask(each(6, "updates"), { limit: 5 });
check("six lists: one group, the query kept, each answer its own", [groups.length, singles.length, groups[0][0], got.map((x) => x.p)], [1, 0, "/v1/sections/100/updates?limit=5", each(6, "updates").map((p) => `/v1${p}?limit=5`)]);
await ask(each(3, "updates"));
check("three: one by one (a group costs as much)", [groups.length, singles.length], [0, 3]);
await ask(each(25, "enrollments"));
check("25: groups of at most 12", [groups.length, Math.max(...groups.map((g) => g.length)) <= GROUP_SIZE, groups.flat().length], [3, true, 25]);
await ask([...each(6, "assignments"), ...each(6, "discussions")]);
check("6 classes' work lists: one by one", [groups.length, singles.length], [0, 12]);
await ask([...each(7, "assignments"), ...each(7, "discussions")]);
check("7 classes': grouped", [groups.flat().length, singles.length], [14, 0]);
await ask(["/users/5/grades", "/messages/inbox", ...each(4, "documents")]);
check("what Multi-Get doesn't take: one by one", [groups.length, singles.length], [0, 6]);

group = () => json({}, 500);
got = await ask(each(5, "updates"));
check("the group fails: each asked by itself", [groups.length, singles.length, got.every((x) => x.from === "single")], [1, 5, true]);
group = (p) => json({ response: p.map((x, i) => i === 1 ? { location: x, response_code: 403, body: "" } : i === 2 ? { location: x, response_code: 500, body: "" } : { location: x, response_code: 200, body: JSON.stringify({ from: "group", p: x }) }) }, 207);
got = await ask(each(5, "updates"));
check("one refused, one failed: the refusal stands, the failed one is asked again", [got[1] instanceof SchoologyError && got[1].status, got[2].from, got[3].from, singles.length], [403, "single", "group", 1]);
group = (p) => json({ response: p.slice().reverse().map((x) => ({ location: x, response_code: 200, body: { p: x } })) }, 207);
got = await ask(each(4, "updates"));
check("answers out of order: nobody gets another class's", got.map((x) => x.p), each(4, "updates").map((p) => `/v1${p}`));
let n = 0;
group = (p) => n++ ? good(p) : json({}, 429);
got = await ask(each(5, "updates"));
check("turned away: the group waits and goes again", [groups.length, singles.length, got[0].from], [2, 0, "group"]);
group = good;
await ask(each(6, "updates"), {}, { ...CREDS, noShare: true });
check("Ask A.I.'s reads: never grouped", [groups.length, singles.length], [0, 6]);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
