// Ask A.I.'s pass and commands (src/aiPass.ts, POST /ai/sh, /ai/perms), and that /ai/ask's steps show what it sent.
// Schoology and Workers AI are faked here.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/aiPass.test.ts
import worker from "../src/index.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { boxesFor, endPass, keepSchoolDates, makePass, makeToolToken, mayUse, noteRead, noteUse, openPass, openToolToken, outputData } from "../src/aiPass.ts";
import { forgetAllReads, freshReads, gatedCreds, READS, schoologyGet, schoologyRequest, type TraceEntry } from "../src/schoology.ts";
import { traceLines } from "../src/askTools.ts";
import { cmd, parseLine, readCmd, toolCmd } from "../src/shellCmd.ts";
import { sealSession, SESSION_COOKIE } from "../src/session.ts";

let passed = 0, failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); } else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

const U = "48151623";
const json = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...headers } });
const fetched: string[] = [];
let busyPath = "";
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const u = new URL(String(input instanceof Request ? input.url : input));
  fetched.push(u.pathname + u.search);
  if (u.pathname === busyPath) return json({}, 429, { "Retry-After": "2" });
  if (u.pathname === `/v1/users/${U}/sections`) return json({ section: [{ id: "9001", course_title: "Spanish 2A", section_title: "S1" }, { id: "9002", course_title: "Algebra 2A", section_title: "S1" }] });
  if (u.pathname === `/v1/users/${U}/grades`) return json({ section: [] });
  const m = u.pathname.match(/^\/v1\/sections\/(\d+)\/assignments$/);
  if (m) return json({ total: 1, assignment: [{ id: `${m[1]}1`, title: `Worksheet ${m[1]}`, due: "2026-12-10 23:59:00", max_points: 10, section_id: m[1] }] });
  return json({}, 404);
}) as typeof fetch;

let picks: any[] = [{ name: "find_assignments", arguments: {} }];
const AI = { async run(model: string, input: any) {
  if (model.includes("bge")) return { data: input.text.map((_: string, i: number) => [i + 1, 1]) };
  if (input.tools) { const r = { choices: [{ message: { tool_calls: picks, content: "DONE" } }] }; picks = []; return r; }
  return { response: "You have a worksheet due." };
} };
const SECRET = "ai-pass-test-secret";
// the per-student store, faked (syncKV): the kept Ask A.I. choice lives here
const STORE = new Map<string, string>();
const SYNC: any = { jurisdiction() { return SYNC; }, idFromName: (n: string) => n, get: () => ({
  getRecord: async (k: string) => STORE.get(k) ?? null, putRecord: async (k: string, v: string) => { STORE.set(k, v); }, deleteRecord: async (k: string) => { STORE.delete(k); } }) };
const ENV: any = { SESSION_SECRET: SECRET, AI, FEATURES_ON: "ai-ask", SIGNIN_SCHOOLS: "district.schoology.com" };
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const SESSION = { token: "t", tokenSecret: "s", key: "k", secret: "s", uid: U };
const cookie = `${SESSION_COOKIE}=${await sealSession(SESSION as any, SECRET)}`;
const APP = "https://app.averages.io";
async function req(method: string, path: string, opts: { body?: unknown; cookie?: string; bearer?: string; origin?: string; env?: any } = {}) {
  resetRateLimits();
  const headers = new Headers({ "Content-Type": "application/json" });
  if (opts.cookie) headers.set("Cookie", opts.cookie);
  if (opts.bearer) headers.set("Authorization", `Bearer ${opts.bearer}`);
  if (opts.origin !== "") headers.set("Origin", opts.origin ?? APP);
  const res = await worker.fetch(new Request(`https://api.averages.io${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), opts.env ?? ENV, CTX);
  return { status: res.status, headers: res.headers, data: (await res.json().catch(() => null)) as any };
}
const sh = (line: string, o: { cookie?: string; bearer?: string; origin?: string; env?: any } = {}) => req("POST", "/ai/sh", { ...o, body: { cmd: line } });

console.log("\nthe pass and a lookup's token");
{
  const p = { uid: U, boxes: ["courses" as const], session: SESSION, id: "p1" };
  const sealed = await makePass(p, SECRET);
  check("a pass opens", await openPass(sealed, SECRET), p);
  check("an expired pass doesn't", await openPass(await makePass(p, SECRET, -1), SECRET), null);
  check("a changed pass doesn't", await openPass(sealed.slice(0, -3) + (sealed.endsWith("AAA") ? "BBB" : "AAA"), SECRET), null);
  check("another secret's pass doesn't", await openPass(sealed, "other-secret"), null);
  check("a pass isn't a lookup's token", await openToolToken(sealed, SECRET), null);
  const tok = await makeToolToken({ uid: U, boxes: ["courses"], session: SESSION, passId: "p1", tool: "list_classes", row: 0 }, SECRET);
  check("a lookup's token isn't a pass", await openPass(tok, SECRET), null);
  check("a lookup's token opens", (await openToolToken(tok, SECRET))?.tool, "list_classes");
  check("a lookup needs every box it names", mayUse("recent_grades", ["grades"]), { ok: false, off: ["assignments"] });
  check("one with no boxes of its own is allowed", mayUse("search", []), { ok: true, off: [] });
  check("no such lookup", mayUse("delete_everything", ["courses"]), null);
}

console.log("\nwhich boxes may read a path");
{
  const t: [string, unknown][] = [
    [`/users/${U}/sections`, "courses"], [`/users/${U}/grades`, "grades,gpa"], [`/users/${U}/events`, "calendar"],
    ["/sections/9001/assignments", "assignments,grades,turnins,files"], ["/sections/9001/assignments/5", "assignments,grades,turnins,files"],
    ["/sections/9001/documents", "files,materials"], ["/courses/9001/folder/0", "materials,files"], ["/sections/9001/grading_categories", "grades"], ["/gradingperiods/4410", "grades,gpa"],
    ["/sections/9001/discussions/4/comments", "assignments"], ["/sections/9001/enrollments", "contacts"], ["/sections/9001/updates", "updates"],
    ["/sections/9001/events", "calendar"], [`/sections/9001/submissions/5/${U}`, "turnins"], ["/messages/inbox/77", "messages"], ["/users/555", "contacts,messages"],
    ["/users/555/sections", null], ["/users/555/grades", null], [`/sections/9001/submissions/5/555`, null], ["/users/me", null], ["/messages/recipients", null], ["/roles/1", null],
  ];
  for (const [p, want] of t) { const b = boxesFor(p, U); check(`${p}`, b === null ? null : want === "courses" ? b.includes("courses") ? "courses" : b.join(",") : b.join(","), want); }
}

console.log("\nthe command line, as the API reads it");
{
  const round = (line: string) => { const p = parseLine(line.slice(2))!; return cmd(p.name, p.kv, ...p.pos); };
  for (const l of [toolCmd("find_assignments", { class: "Spanish 2A", sort: "lowest", limit: 5, average: true }), toolCmd("search", { text: 'the "Gatsby" essay \\ part 2' }),
    toolCmd("ls", { path: "/classes/AP Biology/assignments" }), toolCmd("calculate", { expression: "(18+15)/40*100" }), toolCmd("today", { until: "Dec 18" }),
    readCmd("/v1/sections/12/assignments?start=0&limit=200&with_attachments=true"), readCmd("/v1/users/7/events?start_date=2026-12-01&end_date=2026-12-31&limit=200")])
    check(`round trip: ${l}`, round(l), l);
  check("quoted values stay strings, bare ones become numbers", parseLine('use x a="5" b=5 c=true')!.kv, { a: "5", b: 5, c: true });
  check("an unclosed quote is refused", parseLine('use x a="5'), null);
  check("a value glued to a quote is refused", parseLine('use x a="5"b'), null);
  check("a quoted command name is refused", parseLine('"use" x'), null);
}

console.log("\nPOST /ai/sh");
{
  check("no credentials: 401", (await sh("date")).status, 401);
  check("grant with no cookie: 401", (await sh("grant boxes=\"courses\" ttl=180")).status, 401);
  check("grant from another site: refused", (await sh("grant boxes=\"courses\"", { cookie, origin: "https://evil.example" })).status, 403);
  check("not a command: 400", (await sh('use "x', { cookie })).status, 400);
  const g = await sh('grant boxes="courses,assignments,passwords" ttl=999', { cookie });
  check("grant: a pass for the boxes asked for that exist, 3 minutes at most", [g.status, g.data?.boxes, g.data?.ttl, typeof g.data?.pass], [200, ["courses", "assignments"], 180, "string"]);
  const pass = g.data.pass;
  const off = await sh("use get_gpa", { bearer: pass });
  check("use: a box that's off is a real 403", [off.status, off.headers.get("X-Access"), off.data], [403, "denied", { error: "access_denied", off: ["gpa"] }]);
  const use = await sh('use find_assignments class="Spanish 2A"', { bearer: pass });
  check("use: allowed, a token for its reads", [use.status, typeof use.data?.token, use.data?.tool], [200, "string", "find_assignments"]);
  const tok = use.data.token;
  fetched.length = 0;
  const out = await sh(`dir /schoology/users/${U}/grades`, { bearer: tok });
  check("dir outside the pass: 403, and Schoology isn't asked", [out.status, out.headers.get("X-Access"), fetched.length], [403, "denied", 0]);
  check("another student's classes: 403", [(await sh("dir /schoology/users/555/sections", { bearer: tok })).status, fetched.length], [403, 0]);
  check("a write-shaped path: 403", (await sh("dir /schoology/messages/recipients", { bearer: tok })).status, 403);
  check("cat for a list: 403", (await sh(`cat /schoology/users/${U}/sections`, { bearer: tok })).status, 403);
  check("a read with the pass instead of a token: 401", (await sh(`dir /schoology/users/${U}/sections`, { bearer: pass })).status, 401);
  const inScope = await sh("dir /schoology/sections/9001/assignments limit=200", { bearer: tok });
  check("dir in scope: Schoology's answer, read with the sign-in only the API has", [inScope.status, inScope.data?.assignment?.[0]?.title, fetched], [200, "Worksheet 9001", ["/v1/sections/9001/assignments?limit=200"]]);
  busyPath = "/v1/sections/9002/assignments"; fetched.length = 0;
  const busy = await sh("dir /schoology/sections/9002/assignments", { bearer: tok });
  check("Schoology's 429 goes straight back with its Retry-After (no waiting in the API)", [busy.status, busy.headers.get("Retry-After"), fetched.length], [429, "2", 1]);
  busyPath = "";
  check("the boxes: answered by the API", (await sh("dir /ai/users/permissions", { bearer: pass })).data?.result?.facts?.[0]?.startsWith("2 of the 12 boxes are on"), true);
  check("math: answered by the API", (await sh("calc (18+15)/40*100", { bearer: pass })).data?.result?.head, "(18+15)/40*100 = 82.5");
  check("the date: answered by the API", /^Today is /.test((await sh("date", { bearer: pass })).data?.result?.head ?? ""), true);
  check("tool search: the tools that fit, by meaning", (await sh('dir /ai/tools search="what is due"', { bearer: pass })).data?.names?.length > 0, true);
  const ls = await sh("ls /ai/outputs", { bearer: pass });
  check("ls /ai/outputs: each lookup under this pass, granted or refused", ls.data?.rows?.slice(0, 2), ["get_gpa  403 Access denied", 'find_assignments class="Spanish 2A"  granted · 1 read']);
  // the school calendar dates the app sent with the question: kept with the pass, read with a calendar lookup's token
  const cg = await sh('grant boxes="courses,calendar" ttl=180', { cookie });
  const cpass = (await openPass(cg.data.pass, SECRET))!;
  keepSchoolDates(cpass.id, [{ t: "Winter Recess", kind: "off", date: "2026-12-21", desc: "" }]);
  const ctok = (await sh('use search_calendar type="day_off"', { bearer: cg.data.pass })).data.token;
  const school = await sh("dir /calendar/school", { bearer: ctok });
  check("school calendar: what the app sent, with a calendar token", [school.status, school.data?.dates?.[0]?.t], [200, "Winter Recess"]);
  check("school calendar: a token without the calendar box is refused", (await sh("dir /calendar/school", { bearer: tok })).status, 403);
  check("school calendar: cat isn't a list", (await sh("cat /calendar/school", { bearer: ctok })).status, 403);
  check("school calendar: nothing else under /calendar", (await sh("dir /calendar/link", { bearer: ctok })).status, 403);
  { const o = (await sh("ls /ai/outputs", { bearer: cg.data.pass })).data?.outputs?.[0];
    check("school calendar: in ls /ai/outputs, the command only (not the dates)", [o?.got?.[0]?.cmd, "data" in (o?.got?.[0] ?? {})], ["dir /calendar/school", false]); }
  check("an expired pass: 401", (await sh("ls /ai/outputs", { bearer: await makePass({ uid: U, boxes: [], session: SESSION, id: "x" }, SECRET, -1) })).status, 401);
}

console.log("\nthe runner's reads through the API");
{
  const trace: TraceEntry[] = [];
  let n = 0;
  const waited: number[] = [];
  const gate = gatedCreds(trace, async () => (n++ === 0 ? json({}, 429, { "Retry-After": "0.1" }) : json({ ok: 1 })), (ms) => waited.push(ms));
  check("a 429: waits as long as it said, then sends it again", [await schoologyGet("/sections/1/updates", gate, { limit: 5 }), waited], [{ ok: 1 }, [100]]);
  check("each try is its own line, with the sleep in between", traceLines(trace).run, ["$ dir /schoology/sections/1/updates limit=5", "$ sleep 0.1", "$ dir /schoology/sections/1/updates limit=5"]);
  const denied = gatedCreds([], async () => new Response(JSON.stringify({ error: "access_denied" }), { status: 403, headers: { "X-Access": "denied" } }));
  check("a refused read throws 403", await schoologyGet("/users/1/grades", denied).then(() => 0, (e) => e.status), 403);
  check("and says so in the steps", traceLines(denied.trace).out, ["/schoology/users/1/grades: 403 Access denied (outside this question's pass, so nothing was read)"]);
  check("writes are refused: Ask A.I. only reads", await schoologyRequest("PUT", "/messages/inbox/1", gate, {}).then(() => 0, (e) => e.status), 403);
}

console.log("\nAsk A.I.'s reads are never kept");
{
  const was = READS.on, realNow = Date.now;
  READS.on = true; forgetAllReads();
  let t = realNow();
  Date.now = () => t;
  try {
    const page = { ...SESSION }, ask = { ...SESSION, trace: [] as TraceEntry[], noWait: true, noShare: true };
    fetched.length = 0;
    await schoologyGet("/sections/9001/assignments", ask as any, { start: 0, limit: 200, with_attachments: "true" });
    t += 5_000;
    await schoologyGet("/sections/9001/assignments", page as any, { start: 0, limit: 200, with_attachments: "true" });
    check("a page right after a question reads Schoology itself (nothing the question read was kept)", fetched.length, 2);
    t += 5_000;
    await schoologyGet("/sections/9001/assignments", ask as any, { start: 0, limit: 200, with_attachments: "true" });
    check("and a question never reuses a page's read either", fetched.length, 3);
    t += 5_000;
    await schoologyGet("/sections/9001/assignments", page as any, { start: 0, limit: 200, with_attachments: "true" });
    check("a page's own read is still kept 30 seconds", fetched.length, 3);
    check("a page opened from a notification (?fresh=1) forgets them", freshReads(page as any, t), true);
    await schoologyGet("/sections/9001/assignments", page as any, { start: 0, limit: 200, with_attachments: "true" });
    check("so it reads Schoology again", fetched.length, 4);
    check("once for all of the page's requests together", freshReads(page as any, t + 500), false);
    check("and again 2 seconds later", freshReads(page as any, t + 2_000), true);
  } finally { Date.now = realNow; READS.on = was; forgetAllReads(); }
}

console.log("\nthe choice, kept by the API (/ai/perms)");
{
  const env = { ...ENV, SYNC };
  check("nothing kept yet", (await req("GET", "/ai/perms", { cookie, env })).data, { saved: false, on: false, boxes: [] });
  check("saving needs our app", (await req("PUT", "/ai/perms", { cookie, env, origin: "https://evil.example", body: { on: true, boxes: ["courses"] } })).status, 403);
  check("an unknown box is refused", (await req("PUT", "/ai/perms", { cookie, env, body: { on: true, boxes: ["passwords"] } })).status, 400);
  const put = await req("PUT", "/ai/perms", { cookie, env, body: { on: true, boxes: ["courses", "messages"] } });
  check("saved", [put.status, put.data?.boxes], [200, ["courses", "messages"]]);
  check("read back", (await req("GET", "/ai/perms", { cookie, env })).data?.boxes, ["courses", "messages"]);
  const g = await sh('grant boxes="courses,assignments,grades" ttl=180', { cookie, env });
  check("grant: only the kept boxes, whatever is asked for", g.data?.boxes, ["courses"]);
  await req("PUT", "/ai/perms", { cookie, env, body: { on: false } });
  check("turned off: a pass for nothing", (await sh('grant boxes="courses"', { cookie, env })).data?.boxes, []);
  // switching to Incognito deletes it: nothing about the student stays on our servers
  await req("PUT", "/ai/perms", { cookie, env, body: { on: true, boxes: ["courses"] } });
  { const u = await req("GET", "/ai/usage", { cookie, env });
    check("today's neurons left, for the chat", [u.status, u.data?.limit, typeof u.data?.left, u.data?.left <= u.data?.limit], [200, 1000, "number", true]); }
  check("deleting needs our app", (await req("DELETE", "/ai/perms", { cookie, env, origin: "https://evil.example" })).status, 403);
  const del = await req("DELETE", "/ai/perms", { cookie, env });
  check("deleted", [del.status, STORE.has(`ask:${U}`), (await req("GET", "/ai/perms", { cookie, env })).data?.saved], [200, false, false]);
  const kid = `${SESSION_COOKIE}=${await sealSession({ ...(SESSION as any), inc: true }, SECRET)}`;
  check("an under-13 (Incognito) account can delete too", (await req("DELETE", "/ai/perms", { cookie: kid, env })).status, 200);
  check("but can't save one", (await req("PUT", "/ai/perms", { cookie: kid, env, body: { on: true, boxes: ["courses"] } })).status, 403);
  check("nor ask", (await req("POST", "/ai/ask", { cookie: kid, env, body: { question: "what's due", perms: ["assignments"] } })).status, 403);
}

console.log("\n/ai/ask: every command a step shows is what was sent");
{
  STORE.clear(); fetched.length = 0; picks = [{ name: "find_assignments", arguments: {} }];
  const r = await req("POST", "/ai/ask", { cookie, env: { ...ENV, SYNC }, body: { question: "what assignments do I have", perms: ["courses", "assignments"] } });
  const steps: any[] = r.data?.steps ?? [];
  const byTitle = (t: string) => steps.find((s) => s.title === t);
  check("answered", r.status, 200);
  check("an app that still sends the boxes: they become the kept choice", JSON.parse(STORE.get(`ask:${U}`) ?? "{}").boxes, ["courses", "assignments"]);
  check("getting the pass is silent: no step for it, and no grant line anywhere", [byTitle("Got a pass for this question"), steps.some((s) => /\$ grant /.test(String(s.run)) || (s.res ?? []).some((x: any) => /^grant /.test(x.cmd)))], [undefined, false]);
  check("setting up the connection is only the status line, not a step", byTitle("Setting up the connection"), undefined);
  const look = byTitle("Searched your assignments");
  check("a granted token request isn't shown, nor its reply: only the reads made with it", [steps.some((st) => /^\$ use /m.test(String(st.run))), steps.some((st) => (st.res ?? []).some((x: any) => /^\$ use /.test(x.cmd)))], [false, false]);
  // each read line is one Schoology request the API made (nothing is shared between reads in tests)
  const reads = steps.flatMap((s) => String(s.run).split("\n")).filter((l) => /^\$ (dir|cat) \/schoology\//.test(l));
  check("every read shown is a request the API made (all but the setup's class list), in the same number", reads.sort(), fetched.map((f) => readCmd(f)).filter((l) => !/\/users\/\d+\/sections/.test(l)).sort());
  check("ls /ai/outputs lists the API's own record of the lookups", byTitle("Checked the results")?.out.slice(0, 2), ["list_classes  granted · 1 read", "find_assignments  granted · 2 reads"]);
  const cmds = (st: any) => String(st.run).split("\n").filter((l: string) => l.startsWith("$ ") && !l.startsWith("$ sleep "));
  { const o = JSON.parse(byTitle("Checked the results")?.res?.[0]?.body ?? "{}").outputs ?? [];
    const fa = o.find((x: any) => /^find_assignments/.test(x.lookup));
    check("ls /ai/outputs lists each lookup's commands, never what Schoology sent back", [o.length, fa?.status, fa?.got?.length, fa?.got?.every((g: any) => typeof g.cmd === "string" && !("data" in g)), JSON.stringify(o).includes('"assignment"')], [2, "granted", 2, true, false]); }
  check("each command in a step has the API's reply, in order", steps.filter((st) => st.run).every((st) => JSON.stringify((st.res ?? []).map((x: any) => x.cmd)) === JSON.stringify(cmds(st))), true);
  check("a read the question already made (the class list) isn't sent to Schoology again", fetched.filter((f) => /\/users\/\d+\/sections/.test(readCmd(f))).length, 1);
  check("a read's reply is Schoology's answer as the API sent it", Array.isArray(JSON.parse(look?.res?.[0]?.body ?? "{}").assignment), true);
  check("the pass and tokens never reach the app", [JSON.stringify(steps).includes('"pass":'), JSON.stringify(steps).match(/"(pass|token)":"(?!\(sealed)/g)], [false, null]);
  check("our own code's steps have no command", steps.filter((s) => /Picked|Wrote|Got your question/.test(s.title)).every((s) => s.run === ""), true);

  // a box turned off in Settings, while an old page still sends it: the API refuses, and nothing is read
  await req("PUT", "/ai/perms", { cookie, env: { ...ENV, SYNC }, body: { on: true, boxes: ["courses"] } });
  fetched.length = 0; picks = [{ name: "find_assignments", arguments: {} }];
  const r2 = await req("POST", "/ai/ask", { cookie, env: { ...ENV, SYNC }, body: { question: "what assignments do I have", perms: ["courses", "assignments"] } });
  const s2 = (r2.data?.steps ?? []).find((s: any) => s.title === "Searched your assignments");
  check("refused by the API: the command, then the 403", [s2?.run, s2?.out], ["$ use find_assignments", ['403 Access denied ("Read your assignments" is off in Ask A.I. settings, so nothing was read)']]);
  check("the refusal's reply is the API's own", [s2?.res?.[0]?.status, JSON.parse(s2?.res?.[0]?.body ?? "{}")], [403, { error: "access_denied", off: ["assignments"] }]);
  check("no assignments were read from Schoology", fetched.filter((f) => f.includes("/assignments")), []);
}

console.log("\nwhat a pass keeps in memory");
{
  // nothing a command got is kept: only its line, and only while the question runs
  const row = noteUse("mem-a", "use find_assignments", true);
  for (let i = 0; i < 6; i++) noteRead("mem-a", row, `dir /schoology/sections/1/assignments page=${i}`);
  const kept = outputData("mem-a")[0];
  check("a pass keeps the commands, never replies", [kept.got.length, kept.got.every((g) => Object.keys(g).join() === "cmd")], [6, true]);
  for (let i = 0; i < 100; i++) noteRead("mem-a", row, "dir /schoology/x");
  check("at most 60 commands are noted per lookup (the rest are counted)", [outputData("mem-a")[0].got.length, outputData("mem-a")[0].lookup], [60, "find_assignments"]);
  endPass("mem-a");
  check("an answered question's pass is gone at once", outputData("mem-a"), []);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
