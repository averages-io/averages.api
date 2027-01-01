// Ask A.I.'s lookups (src/askTools.ts) over a made-up Schoology student; Schoology is faked here.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/askTools.test.ts

import { allowedTools, calc, classesNamed, cleanSchoolDates, deniedOut, runTool, reader, toolSpecs, traceLines, KIND_RE } from "../src/askTools.ts";
import type { TraceEntry } from "../src/schoology.ts";
import { readCmd, toolCmd } from "../src/shellCmd.ts";

let passed = 0, failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { passed++; console.log("  PASS  " + name); } else { failed++; console.log("  FAIL  " + name + "\n    expected " + e + "\n    actual   " + a); }
}

const UID = "777";
const CLASSES: [string, string, number | null][] = [["11", "AP Human Geog A", 85.26], ["12", "Algebra 2A", 93.82], ["13", "Spanish 2A", 77.25]];
const WORK: Record<string, [string, string, number | null, number, number][]> = {
  "11": [["FRQ: Map Projections", "2026-09-30", 5, 7, 2], ["Unit 2 Exam", "2026-10-27", 50, 60, 0], ["Unit 3 Essay", "2026-12-08", null, 40, 1]],
  "12": [["HW 4.2", "2026-11-06", 4, 10, 1], ["Quiz 4A", "2026-11-13", 19, 20, 0]],
  "13": [["Prueba: Preterite", "2026-10-08", 31, 50, 0], ["Vocab Worksheet", "2026-12-05", null, 20, 0]],
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const seen: string[] = [];
const gradedAt: Record<string, string> = {};   // by title: when it was graded
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const u = new URL(String(input instanceof Request ? input.url : input));
  seen.push(u.pathname);
  if (u.pathname === `/v1/users/${UID}/sections`) return json({ section: CLASSES.map(([id, name]) => ({ id, course_title: name, section_title: "S1" })) });
  if (u.pathname === `/v1/users/${UID}/grades`) return json({ section: CLASSES.map(([id, , pct]) => ({ section_id: id, final_grade: pct === null ? [] : [{ period_id: "p1", grade: pct }],
    period: [{ period_id: "p1", assignment: WORK[id].filter((w) => w[2] !== null).map(([, , got, of], i) => ({ assignment_id: `${id}0${WORK[id].findIndex((x) => x[2] === got)}`, grade: got, max_points: of, ...(gradedAt[WORK[id].find((x) => x[2] === got)![0]] ? { timestamp: Date.parse(gradedAt[WORK[id].find((x) => x[2] === got)![0]]) / 1000 } : {}) })) }] })) });
  const m = u.pathname.match(/^\/v1\/sections\/(\d+)\/assignments$/);
  if (m) return json({ total: WORK[m[1]].length, assignment: WORK[m[1]].map(([title, due, , of, att], i) => ({ id: `${m[1]}0${i}`, title, due: `${due} 23:59:00`, max_points: of,
    attachments: att ? { files: { file: Array.from({ length: att }, (_, k) => ({ id: `${m[1]}${i}${k}`, title: `sheet${k}.pdf` })) } } : undefined })) });
  // course materials (Dec 2026): a folder in a folder in AP Human Geog A, and the class's documents
  const F: Record<string, unknown[]> = {
    "11/0": [{ id: "601", title: "Unit 1", type: "folder" }, { id: "701", title: "Syllabus", type: "document" }],
    "11/601": [{ id: "702", title: "Unit 1 Notes", type: "document" }, { id: "602", title: "Week 1", type: "folder" }, { id: "709", title: "Hidden", type: "document", published: "0" }],
    "11/602": [{ id: "703", title: "Map Quiz Review", type: "page" }],
  };
  const f = u.pathname.match(/^\/v1\/courses\/(\d+)\/folder\/(\d+)$/);
  if (f) return json({ "folder-item": F[`${f[1]}/${f[2]}`] ?? [] });
  const d = u.pathname.match(/^\/v1\/sections\/(\d+)\/documents$/);
  if (d) return json({ document: d[1] === "11" ? [{ id: "701", title: "Syllabus", attachments: { files: { file: [{ id: "9701", title: "syllabus.pdf", filename: "syllabus.pdf" }] } } },
    { id: "702", title: "Unit 1 Notes", attachments: { files: { file: [{ id: "9702", title: "Unit 1 Notes.docx", filename: "Unit 1 Notes.docx" }] } } },
    { id: "704", title: "Loose Handout", attachments: { links: { link: [{ id: "9704", title: "Handout", url: "https://example.com" }] } } }] : d[1] === "13" ? [{ id: "801", title: "Vocab List" }] : [] });
  // a turn-in check Schoology can't answer (any other submissions path is a 404: nothing turned in)
  if (u.pathname.startsWith("/v1/sections/12/submissions/")) return json({ error: "down" }, 500);
    // the calendar (Dec 2026): a class exam (an event, not an assignment), a due date, a club event
  if (u.pathname === `/v1/users/${UID}/events`) return json({ event: [
    { id: "5001", title: "Unit 3 Exam", start: "2026-12-04 00:00:00", all_day: 1, type: "event", section_id: "11" },
    { id: "5002", title: "HW 5.1 Exponentials", start: "2026-12-07 23:59:00", type: "assignment", section_id: "12", assignment_id: "5002" },
    { id: "5003", title: "Spanish Club", start: "2026-12-09 15:00:00", type: "event", section_id: "13" }] });
  // an inbox with no sender names, like the review account's
  if (u.pathname === "/v1/messages/inbox") return json({ message: [{ id: "61", subject: "Vocab quiz moved", message: "The quiz is Friday now.", message_status: "unread", last_updated: 1764800000 }, { id: "62", subject: "Essay feedback", message: "See my comments.", message_status: "read", last_updated: 1764700000 }] });
  if (u.pathname === "/v1/sections/13/events") return json({ event: [{ id: "5003", title: "Spanish Club", start: "2026-12-09 15:00:00", type: "event", section_id: "13" }] });
  return json({}, 404);
}) as typeof fetch;

const ALL = ["courses", "grades", "assignments"] as const;
const mk = (perms: readonly string[] = ALL) => {
  const ctx = { messages: false, creds: { key: "k", secret: "s", token: "t", tokenSecret: "ts", trace: [] as TraceEntry[] } as any, uid: UID, perms: perms as any, now: Date.UTC(2026, 11, 4), patient: <T,>(f: () => Promise<T>) => f() };
  return { ctx, rd: reader(ctx) };
};
const titles = (r: { items: { title: string }[] }) => r.items.map((x) => x.title);

console.log("\nwhich lookups are offered");
check("only what was allowed", allowedTools(["courses", "grades"], false).filter((n) => !["ls", "open_item", "search", "today", "calculate", "letter_for", "ask_back", "list_tools", "available_permissions"].includes(n)), ["list_classes", "class_summary", "class_schedule", "grade_breakdown", "what_it_takes", "what_if", "grade_trend"]);
check("messages with its own switch", allowedTools(["assignments"], true).includes("find_messages") && !allowedTools(["assignments"], false).includes("find_messages"), true);
check("every permission has a lookup", allowedTools(["courses", "grades", "assignments", "calendar", "files", "materials", "gpa", "turnins", "contacts", "updates"], true).length, 37);   // with list_tools and available_permissions
check("specs in the tools shape", (toolSpecs(["get_gpa"])[0] as any).function.name, "get_gpa");

console.log("\nclass names");
const cs = CLASSES.map(([id, name]) => ({ id, name }));
check("'ap' means AP Human Geog A", classesNamed(cs, "my ap class").list.map((c) => c.name), ["AP Human Geog A"]);
check("'spanish' matches", classesNamed(cs, "Spanish").list.map((c) => c.name), ["Spanish 2A"]);
check("left out: every class", classesNamed(cs, undefined).list.length, 3);
check("no such class", classesNamed(cs, "chemistry").unknown, true);

console.log("\nfind_assignments");
{
  const { ctx, rd } = mk();
  const r = await runTool("find_assignments", { has_attachments: true }, ctx, rd);
  check("attachments: only those with files", titles(r), ["Unit 3 Essay", "HW 4.2", "FRQ: Map Projections"]);
  check("attachments: the count is in the heading", r.head, "Assignments with attachments, coming up first, then past (3)");
  check("attachments: the count on the card", r.items[2].sub, "AP Human Geog A · Due Wed, Sep 30 · 11:59 PM · 2 attachments");
  check("no grades read for that", r.reads.some((x) => x.path.endsWith("/grades")), false);
}
{
  const { ctx, rd } = mk();
  const r = await runTool("find_assignments", { score_at_most: 70 }, ctx, rd);
  check("70% or lower: exact, lowest first", titles(r), ["HW 4.2", "Prueba: Preterite"]);
  check("70% or lower: score on the card", r.items[0].sub, "Algebra 2A · Due Fri, Nov 6 · 11:59 PM · 4/10 (40%) · 1 attachment");
}
{
  const { ctx, rd } = mk();
  const r = await runTool("find_assignments", { class: "ap", sort: "lowest" }, ctx, rd);
  check("one class reads only that class", r.reads.filter((x) => x.path.includes("/assignments")).map((x) => x.path.split("?")[0]), ["/v1/sections/11/assignments"]);
  check("its lowest first, ungraded last", titles(r), ["FRQ: Map Projections", "Unit 2 Exam", "Unit 3 Essay"]);
}
{
  const { ctx, rd } = mk();
  check("kind: tests", titles(await runTool("find_assignments", { kind: "test" }, ctx, rd)), ["Unit 2 Exam", "Prueba: Preterite"]);
  check("due this week, soonest first", titles(await runTool("find_assignments", { due: "this_week" }, ctx, rd)), ["Vocab Worksheet", "Unit 3 Essay"]);
  check("past due, no grade", titles(await runTool("find_assignments", { status: "past_due" }, ctx, rd)), []);
  check("homework: only what's called homework when there is some", titles(await runTool("find_assignments", { class: "spanish", kind: "homework" }, ctx, rd)), ["Vocab Worksheet"]);
  const hw = await runTool("find_assignments", { class: "ap", kind: "homework" }, ctx, rd);
  // the live test (Dec 9): "any messages from her" read as from="park", and the inbox names no senders
  const mf = await runTool("find_messages", { from: "park" }, { ...ctx, messages: true }, rd);
  check("messages from a name the inbox doesn't give: all of them, and says so", [titles(mf), mf.facts[0]?.startsWith("The inbox doesn't say who sent"), mf.answer], [["Vocab quiz moved", "Essay feedback"], true, "Your inbox doesn't show who sent each message, so I can't tell which are from Park. Here are all 2 of your messages."]);
  check("homework in a class where nothing is called that: its assignments that aren't tests", [titles(hw).sort(), hw.head.startsWith("Assignments"), hw.facts.some((f) => /None is called homework/.test(f))], [["FRQ: Map Projections", "Unit 3 Essay"], true, true]);
  check("an unknown class says so", (await runTool("find_assignments", { class: "chemistry" }, ctx, rd)).head, 'No class matches "chemistry".');
}
{
  const { ctx, rd } = mk(["assignments"]);
  const r = await runTool("find_assignments", { score_below: 50 }, ctx, rd);
  check("scores without the grades tick: refused, naming the box", r.head, 'Ask A.I. isn\'t allowed to read this: "Read your grades" is off in Settings > A.I. Models, so nothing was read.');
  const r2 = await runTool("find_assignments", {}, ctx, rd);
  check("no class names without the courses tick", r2.items.every((x) => !x.sub.includes("Algebra")), true);
}

console.log("\nlist_classes and get_gpa");
{
  const { ctx, rd } = mk();
  const r = await runTool("list_classes", { sort: "grade_lowest" }, ctx, rd);
  check("classes, lowest grade first", titles(r), ["Spanish 2A", "AP Human Geog A", "Algebra 2A"]);
  check("heading with the count", r.head, "Your classes, lowest grade first (3)");
  const { ctx: c2, rd: r2 } = mk(["courses"]);
  check("no grades without the tick", (await runTool("list_classes", {}, c2, r2)).items[0].sub, "Class");
  const { ctx: c3, rd: r3 } = mk(["gpa"]);
  const g = await runTool("get_gpa", {}, c3, r3);
  check("GPA from the grades, no class names without courses", [g.items.length, g.head.startsWith("Estimated GPA ")], [0, true]);
}

console.log("\nnot allowed");
{
  const { ctx, rd } = mk(["courses", "grades", "assignments"]);
  const r = await runTool("find_turnins", { files_only: true }, ctx, rd);
  check("turn-ins off: says so, reads nothing", [r.head.includes('"Read your turn-ins" is off'), r.reads.length, r.items.length], [true, 0, 0]);
  const m = await runTool("find_messages", {}, ctx, rd);
  check("messages off: says so", m.head.includes('"Read your messages" is off'), true);
  const { ctx: c2, rd: r2 } = mk(["courses"]);
  const g = await runTool("list_classes", {}, c2, r2);
  check("grades off: the list says so", [g.head, g.facts.length], ["Your classes (grades not shared) (3)", 1]);
  const { ctx: c3, rd: r3 } = mk();
  check("one class's grade", (await runTool("list_classes", { class: "spanish" }, c3, r3)).items.map((x) => [x.title, x.sub]), [["Spanish 2A", "Current grade C+ (77.25%)"]]);
}

console.log("\nthe agent's tools");
{
  const run = async (n: string, args: Record<string, unknown>, perms: readonly string[] = ALL) => { const { ctx, rd } = mk(perms); return runTool(n as any, args, ctx, rd); };
  check("calculate: exact", calc("(18+15+20)/60*100"), 88.33333333333333);
  check("calculate: not code", calc("process.exit()"), null);
  check("calculate: percent sign", calc("50% * 40"), 20);
  check("today: days until a date", (await run("today", { until: "Dec 18" })).facts, ["Today is Friday, Dec 4, 2026.", "Fri, Dec 18 is 14 days from today (2 weeks and 0 days; 10 school days or so)."]);
  check("letter for a percent", (await run("letter_for", { percent: 88.5 })).head.startsWith("88.5% is a B+ (3.3 GPA points)"), true);
  // AP Human Geog: 5/7 and 50/60 graded = 55/67 (82.09%), every point counts the same
  const need = await run("what_it_takes", { class: "ap", target: "B+" });
  check("what it takes: the exact score", need.items.map((x) => x.sub), ["You need 85% (85/100) to reach 87%"]);
  check("what it takes: out of reach says so", (await run("what_it_takes", { class: "ap", target: "A+" })).items[0].sub.startsWith("Out of reach with one 100-point assignment"), true);
  check("what it takes: asks which class", (await run("what_it_takes", { target: "A" })).head, "Which class? Name one to work this out.");
  check("what if: the new grade", (await run("what_if", { class: "ap", score: "80" })).items[0].sub, "AP Human Geog A would be 84.01% (B), down 1.25 points from 85.26%");
  check("what if: points", (await run("what_if", { class: "ap", score: "40/40" })).items[0].sub, "AP Human Geog A would be 91.96% (A-), up 6.7 points from 85.26%");
  check("grade breakdown", (await run("grade_breakdown", { class: "ap" })).items.map((x) => x.sub), ["82.09% (55/67 over 2 graded)"]);
  check("next due, soonest first", titles(await run("next_due", {})), ["Vocab Worksheet", "Unit 3 Essay"]);
  check("next due: with days left", (await run("next_due", {})).items[0].sub, "Spanish 2A · Due Sat, Dec 5 · 11:59 PM (tomorrow) · 20 pts");
  check("missing: nothing", (await run("missing_work", {})).head, "Nothing missing or past due. 🎉");
  check("recent grades: by due date when Schoology gives no graded time", titles(await run("recent_grades", {})), ["Quiz 4A", "HW 4.2", "Unit 2 Exam", "Prueba: Preterite", "FRQ: Map Projections"]);
  {
    // the student's Friday Dec 4, midnight, in Los Angeles
    Object.assign(gradedAt, { "Quiz 4A": "2026-12-04T05:30:00Z", "HW 4.2": "2026-12-04T09:00:00Z", "Unit 2 Exam": "2026-11-29T20:00:00Z", "Prueba: Preterite": "2026-11-25T20:00:00Z", "FRQ: Map Projections": "2026-10-20T20:00:00Z" });
    const at = async (args: Record<string, unknown>) => { const { ctx, rd } = mk(); return runTool("recent_grades" as any, args, { ...ctx, zone: "America/Los_Angeles" } as any, rd); };
    const week = await at({ when: "this_week" });
    check("graded this week: only the last 7 days", [titles(week), week.head], [["HW 4.2", "Quiz 4A", "Unit 2 Exam"], "Grades from the last 7 days, newest first (3)"]);
    check("graded at 9:30 last night, their time: yesterday, not today", [titles(await at({ when: "yesterday" })), titles(await at({ when: "today" }))], [["Quiz 4A"], ["HW 4.2"]]);
    check("last week, 30 days, 2 days", [titles(await at({ when: "last_week" })), titles(await at({ when: "past_month" })).length, titles(await at({ days: 2 }))], [["Prueba: Preterite"], 4, ["HW 4.2", "Quiz 4A"]]);
    check("no time named: all of them", titles(await at({})).length, 5);
    gradedAt["HW 4.2"] = "2026-10-01T20:00:00Z";
    check("nothing then: says so", (await at({ when: "today" })).head, "No grades from today.");
    for (const k of Object.keys(gradedAt)) delete gradedAt[k];
  }
  check("recent grades need both ticks", (await run("recent_grades", {}, ["grades"])).head.includes('"Read your assignments" is off'), true);
  check("ls /", titles(await run("ls", { path: "/" })), ["/classes"]);
  check("ls a class's assignments", titles(await run("ls", { path: "/classes/Algebra/assignments" })), ["Quiz 4A", "HW 4.2"]);
  const o = await run("open_item", { kind: "assignment", name: "unit 3 essay" });
  check("open: the assignment in full", [o.head, o.facts.includes("Worth 40 points."), o.facts.includes("Not graded yet.")], ["Unit 3 Essay", true, true]);
  check("open: a message needs its switch", (await run("open_item", { kind: "message", name: "essay" })).head.includes('"Read your messages" is off'), true);
  check("search: everything allowed", titles(await run("search", { text: "essay" })), ["Unit 3 Essay"]);
  check("workload: busiest day first", (await run("workload", { days: 7 })).items.map((x) => x.title), ["Sat, Dec 5 (tomorrow): 1 due", "Tue, Dec 8 (in 4 days): 1 due"]);
  check("study plan: bigger work starts earlier", (await run("study_plan", {})).items.map((x) => x.sub.split(" · ")[0]), ["Start today", "Start Sun, Dec 6"]);
  // run 4 (Dec 4)
  check("average: every graded one counts", (await run("find_assignments", { class: "algebra", status: "graded", average: true })).facts.find((f) => f.startsWith("Average")), "Average of these 2 scores: 67.5% (each counted the same); 23/30 points in all (76.67%).");
  check("names: 'my' and 'the' don't have to be in the title", titles(await run("find_assignments", { name: "my unit 3 essay" })), ["Unit 3 Essay"]);
  check("check turn-in: no name asks back without reading", (await run("check_turnin", {}, ["courses", "assignments", "turnins"])).head, "Which assignment?");
  check("today: 1 week, not 1 weeks", (await run("today", { until: "Dec 11" })).facts[1].includes("(1 week and 0 days;"), true);
  const sch = await run("class_schedule", {});
  check("periods: a section isn't a period", [sch.items[0].sub, sch.facts[0]], ["No period listed", "Schoology doesn't say which period any class is, so the period isn't known."]);
}
console.log("\nfind_drafts");
{
  const D = Date.UTC(2026, 11, 3, 15);
  const rows = [
    { app: "gdrive" as const, name: "Unit 3 Essay (my draft)", from: "", section: "11", assignment: "1102", ext: "docx", createdAt: D - 86_400_000, editedAt: D },
    { app: "canva" as const, name: "Vocab poster", from: "sheet0.pdf", section: "13", assignment: "1301", ext: "", createdAt: D - 3 * 86_400_000, editedAt: D - 2 * 86_400_000 },
  ];
  const go = async (args: Record<string, unknown>, perms: readonly string[] = [...ALL, "drafts"], list: typeof rows | null = rows) => { const { ctx, rd } = mk(perms); (ctx as any).drafts = async () => { if (!list) throw new Error("down"); return list; }; return runTool("find_drafts", args, ctx, rd); };
  const r = await go({});
  check("drafts: newest edit first, with the assignment and class", r.items.map((x) => [x.title, x.sub, x.href]), [
    ["Unit 3 Essay (my draft)", "Google Doc · for Unit 3 Essay · AP Human Geog A · Due Tue, Dec 8 · 11:59 PM (in 4 days) · edited yesterday", "/course-hub?course=11&a=1102"],
    ["Vocab poster", "Canva design · for Vocab Worksheet · Spanish 2A · Due Sat, Dec 5 · 11:59 PM (tomorrow) · edited 3 days ago", "/course-hub?course=13&a=1301"]]);
  check("drafts: only Canva's", titles(await go({ app: "canva" })), ["Vocab poster"]);
  check("drafts: one class", titles(await go({ class: "spanish" })), ["Vocab poster"]);
  check("drafts: none says what drafts are", (await go({}, [...ALL, "drafts"], [])).head.startsWith("No drafts. Drafts are the Canva designs"), true);
  check("drafts: need their own box", (await go({}, ALL)).head, 'Ask A.I. isn\'t allowed to read this: "Read your drafts" is off in Settings > A.I. Models, so nothing was read.');
  check("drafts: without assignments, no titles are read", (await go({}, ["courses", "drafts"])).items[0].sub, "Google Doc · AP Human Geog A · edited yesterday");
  check("drafts: a failed read says so", (await go({}, [...ALL, "drafts"], null)).head, "Your drafts couldn't be read just now.");
}
check("a final draft isn't a test", [KIND_RE.test.test("Persuasive Essay: Final Draft"), KIND_RE.test.test("Final Exam"), KIND_RE.test.test("Biology Final")], [false, true, true]);

console.log("\na box that's off: refused before anything is read (Dec 2026)");
{
  const { ctx, rd } = mk(["grades"]);
  seen.length = 0;
  const r = await runTool("list_classes", {}, ctx, rd);
  check("refused for the box that's off", r.denied, ["courses"]);
  check("nothing is read from Schoology", [r.reads.length, seen.length], [0, 0]);
  check("the API's refusal, as the step says it", deniedOut(r.denied!), '403 Access denied ("Read your courses" is off in Ask A.I. settings, so nothing was read)');
  const two = await runTool("find_turnins", {}, ctx, rd);
  check("the box that's off is named", deniedOut(two.denied!), '403 Access denied ("Read your turn-ins" is off in Ask A.I. settings, so nothing was read)');
  check("an allowed lookup isn't refused", (await runTool("list_classes", {}, mk().ctx, mk().rd)).denied, undefined);
}

console.log("\ncourse materials, inside the folders (Dec 2026)");
{
  const { ctx, rd } = mk([...ALL, "materials"]);
  const r = await runTool("find_materials", {}, ctx, rd);
  check("every class in class order, inside the folders, each once", r.items.map((x) => `${x.title} | ${x.sub}`), [
    "Vocab List | Spanish 2A · Document",
    "Unit 1 | AP Human Geog A · Folder", "Syllabus | AP Human Geog A · Document", "Week 1 | AP Human Geog A · Folder · in Unit 1",
    "Unit 1 Notes | AP Human Geog A · Document · in Unit 1", "Map Quiz Review | AP Human Geog A · Page · in Unit 1 / Week 1", "Loose Handout | AP Human Geog A · Document"].sort((x, y) => (x.includes("Spanish") ? 1 : 0) - (y.includes("Spanish") ? 1 : 0)));
  check("an unpublished item isn't listed", titles(r).includes("Hidden"), false);
  // each one's type, for its icon (a folder stays a folder; a document is its file's type, or a link)
  check("the types for the icons", r.items.map((x: any) => `${x.title}=${x.type}`), ["Unit 1=folder", "Syllabus=pdf", "Week 1=folder", "Unit 1 Notes=docx", "Map Quiz Review=page", "Loose Handout=link", "Vocab List="]);
  const one = await runTool("find_materials", { class: "AP", name: "map quiz" }, mk([...ALL, "materials"]).ctx, mk([...ALL, "materials"]).rd);
  check("a name inside a folder is found", titles(one), ["Map Quiz Review"]);
}

console.log("\nthe steps");
{
  const { ctx, rd } = mk();
  const r = await runTool("find_assignments", { has_attachments: true }, ctx, rd);
  const t = traceLines(r.reads);
  check("each request as it was made", t.run[0], `$ dir /schoology/users/${UID}/sections`);
  check("a request that worked says nothing more", t.out, []);
  check("a wait goes right after the read Schoology refused, and the retry is its own line", traceLines([{ method: "GET", path: "/v1/users/7/grades", status: 429, ms: 30, waitedMs: 1240 }, { method: "GET", path: "/v1/users/7/grades", status: 200, ms: 80 }]).run, ["$ dir /schoology/users/7/grades", "$ sleep 1.2", "$ dir /schoology/users/7/grades"]);
  check("the command that was sent is the line shown", traceLines([{ method: "GET", path: "/v1/users/7/grades", status: 200, ms: 8, line: "$ dir /schoology/users/7/grades" }]).run, ["$ dir /schoology/users/7/grades"]);
  check("one that failed says how", traceLines([{ method: "GET", path: "/v1/sections/9/assignments", status: 429, ms: 40 }]).out, ["/schoology/sections/9/assignments: 429 Too Many Requests"]);
  check("one the API refused says so", traceLines([{ method: "GET", path: "/v1/sections/9/updates", status: 403, ms: 4, denied: true }]).out, ["/schoology/sections/9/updates: 403 Access denied (outside this question's pass, so nothing was read)"]);
}
{
  // every command is a shell line (Dec 2026): lookups as use name key="value", Schoology reads as dir/cat, Ask A.I. itself as /ai paths
  check("a lookup", toolCmd("find_assignments", { class: "Spanish 2A", sort: "lowest", limit: 5 }), '$ use find_assignments class="Spanish 2A" sort="lowest" limit=5');
  check("empty values left out", toolCmd("find_assignments", { class: "", graded: undefined, keywords: [] }), "$ use find_assignments");
  check("the boxes", toolCmd("available_permissions", {}), "$ dir /ai/users/permissions");
  check("what it can do", toolCmd("list_tools", {}), "$ dir /ai/tools");
  check("the date", toolCmd("today", {}), "$ date");
  check("days until a date", toolCmd("today", { until: "Dec 18" }), '$ date until="Dec 18"');
  check("a folder", toolCmd("ls", { path: "/classes/AP Biology/assignments" }), '$ ls "/classes/AP Biology/assignments"');
  check("math", toolCmd("calculate", { expression: "(18+15)/40*100" }), "$ calc (18+15)/40*100");
  check("a quote in a value", toolCmd("search", { query: 'the "Gatsby" essay' }), '$ use search query="the \\"Gatsby\\" essay"');
  check("a list read", readCmd("/v1/sections/12/assignments?start=0&limit=200&with_attachments=true"), "$ dir /schoology/sections/12/assignments start=0 limit=200 with_attachments=true");
  check("one item read", readCmd("/v1/sections/12/assignments/99"), "$ cat /schoology/sections/12/assignments/99");
}

console.log("\nwhat to work on next starts with what's overdue (Dec 2026)");
{
  // Dec 6: the Vocab Worksheet (Spanish, due Dec 5) is past due with no grade
  const { ctx, rd } = mk(); ctx.now = Date.UTC(2026, 11, 6, 12);
  const plan = await runTool("study_plan", {}, ctx, rd);
  check("the overdue one is first, marked", [plan.items[0]?.title, plan.items[0]?.sub.split(" · ").slice(0, 2)], ["Vocab Worksheet", ["Overdue", "start today"]]);
  check("then the plan", plan.items[1]?.title, "Unit 3 Essay");
  check("it says what past due with no grade can mean", plan.facts.some((f) => /1 is past due with no grade.*turned in and isn't graded yet/.test(f)), true);
  const next = await runTool("next_due", {}, mk().ctx.now ? (() => { const m = mk(); m.ctx.now = ctx.now; return m.ctx; })() : ctx);
  check("what's due next, too", next.items[0]?.title, "Vocab Worksheet");
  const m = mk(["courses", "assignments"]); m.ctx.now = ctx.now;
  const blind = await runTool("study_plan", {}, m.ctx, m.rd);
  check("without grades, past work is left out and it says why", [titles(blind).includes("Vocab Worksheet"), blind.facts.some((f) => /Past-due work isn't included/.test(f))], [false, true]);
}

console.log("\nabout Ask A.I. itself (Dec 2026)");
{
  const run = async (n: string, perms: readonly string[] = ALL) => { const { ctx, rd } = mk(perms); return runTool(n as any, {}, ctx, rd); };
  const tools = await run("list_tools");
  check("list_tools: everything it can do, no Schoology request", [tools.items.length, tools.more, tools.reads.length], [19, 0, 0]);
  check("list_tools: a ready one has a question to try (an example, not a link)", tools.items[0], { title: "Your grade in each class", kind: "example", href: "", sub: 'Try: "what\'s my grade in Spanish?"' });
  check("list_tools: an off one names its box", tools.items.find((x) => x.title.startsWith("Your calendar"))?.sub, 'Off: turn on "Read your calendar"');
  check("list_tools: the count of ready ones is said", /^Ask A\.I\. answers .* (\d+) of the 19 things it can do are ready/.test(tools.facts[0]), true);
  check("list_tools: what it can't do", /can't change anything in Schoology/.test(tools.facts[1]), true);
  const boxes = await run("available_permissions");
  check("available_permissions: every box, on or off", boxes.items.map((x) => `${x.title}: ${x.sub.split(" · ")[0]}`).slice(0, 4), ["Read your courses: On", "Read your grades: On", "Read your assignments: On", "Read your calendar: Off"]);
  check("available_permissions: twelve boxes, messages and drafts last", [boxes.items.length, boxes.items[10].title, boxes.items[11].title], [12, "Read your messages", "Read your drafts"]);
  check("available_permissions: what an on box reads", boxes.items[0].sub, "On · class names, periods, teachers and each class's grade");
  check("available_permissions: the count", boxes.facts[0].startsWith("3 of the 12 boxes are on. On: Read your courses, Read your grades, Read your assignments. Off: Read your calendar"), true);
  check("both need no box", [(await run("list_tools", [])).items.length, (await run("available_permissions", [])).items.length], [19, 12]);
}

console.log("\ncode-written answers");
{
  const run = async (n: string, args: Record<string, unknown>, perms: readonly string[] = [...ALL, "turnins"]) => { const { ctx, rd } = mk(perms); return runTool(n as any, args, ctx, rd); };
  const no = await run("check_turnin", { name: "vocab worksheet" });
  check("turn-in: a 404 is not turned in", [no.head, no.answer], ["Vocab Worksheet: not turned in yet", "No, Vocab Worksheet hasn't been turned in yet (due Sat, Dec 5 · 11:59 PM)."]);
  const cant = await run("check_turnin", { name: "quiz 4a" });
  check("turn-in: a failed check says it couldn't tell", [cant.head, cant.items[0].sub.includes("Couldn't check"), cant.answer], ["Quiz 4A: couldn't check", true, "I couldn't check whether you turned in Quiz 4A: Schoology didn't answer. Check it on the assignment's page."]);
  check("what if: said from Schoology's grade", (await run("what_if", { class: "ap", score: "80" }, ALL)).answer, "With 80% on it, AP Human Geog A would be 84.01% (B), down 1.25 points from 85.26%.");
  check("what it takes: said exactly", (await run("what_it_takes", { class: "ap", target: "B+" }, ALL)).answer, "To reach 87% in AP Human Geog A, you need 85% (85/100) on your next 100-point assignment.");
}

console.log("\nsubjects");
{
  const { subjectClasses } = await import("../src/subjects.ts");
  const names = ["AP Human Geog A", "Algebra 2A", "English 101", "Hon Biology", "Spanish 2A", "Stock Investing Club"];
  check("math, inglés, ciencias, social studies", [subjectClasses("math", names), subjectClasses("inglés", names), subjectClasses("ciencias", names), subjectClasses("social studies", names)], [["Algebra 2A"], ["English 101"], ["Hon Biology"], ["AP Human Geog A"]]);
  check("not a subject: nothing", subjectClasses("homework", names), []);
  check("the class matcher uses them", classesNamed(cs, "math").list.map((c) => c.name), ["Algebra 2A"]);
  const { ctx, rd } = mk(); const one = await runTool("list_classes", { class: "math" }, ctx, rd);
  check("one class's grade: said by our code", one.answer, "You have an A (93.82%) in Algebra 2A.");
  const g = await runTool("get_gpa", {}, mk(["courses", "grades", "gpa"]).ctx, mk(["courses", "grades", "gpa"]).rd);
  check("GPA: said by our code", /^Your GPA is \d\.\d\d \(unweighted 4\.0 scale, from 3 graded classes\)/.test(g.answer ?? ""), true);
}

console.log("\nsearch_calendar");
{
  // the school calendar the student imported: one row a day, a break's weekdays only
  const raw = [
    ...["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"].map((date, i) => ({ id: `up${i}`, t: "Winter Recess", kind: "off", date, desc: "", file: "cal.pdf" })),
    { id: "upa", t: "End of Second Quarter", kind: "event", date: "2026-12-17", desc: "" },
    { id: "upb", t: "Martin Luther King Jr. Day", kind: "off", date: "2027-01-18", desc: "" },
    { id: "bad", t: "No date", kind: "off", date: "soon" }, "junk",
  ];
  const dates = cleanSchoolDates(raw)!;
  check("school dates: only well-formed days", [dates.length, dates[0]], [12, { t: "Winter Recess", kind: "off", date: "2026-12-21", desc: "" }]);
  check("school dates: not a list is none", cleanSchoolDates({}), null);
  const go = async (args: Record<string, unknown>, perms: readonly string[] = [...ALL, "calendar"], list: typeof dates | null = dates) => {
    const { ctx, rd } = mk(perms); (ctx as any).schoolDates = async () => { if (!list) throw new Error("down"); return list; };
    const before = seen.length; const r = await runTool("search_calendar", args, ctx, rd); return { r, reads: seen.slice(before) };
  };
  const off = await go({ type: "day_off" });
  check("days off: a break is one row, its days counted", off.r.items.map((x) => [x.title, x.sub]), [
    ["Winter Recess", "Dec 21 to Jan 1 · 10 school days · No school · in 17 days · School calendar"],
    ["Martin Luther King Jr. Day", "Mon, Jan 18 · No school · in 45 days · School calendar"]]);
  check("days off: nothing read from Schoology", off.reads, []);
  check("days off: by name", titles((await go({ type: "day_off", text: "winter" })).r), ["Winter Recess"]);
  check("days off: none in a week", (await go({ type: "day_off", when: "this_week" })).r.head, "Nothing found: days off in the next 7 days.");
  check("days off: no import says how to add one", (await go({ type: "day_off" }, [...ALL, "calendar"], [])).r.facts[0].startsWith("No school calendar has been imported."), true);
  const all = await go({ when: "this_month" });
  check("everything: Schoology's and the school's, soonest first", all.r.items.map((x) => x.title), ["Unit 3 Exam", "HW 5.1 Exponentials", "Spanish Club", "End of Second Quarter", "Winter Recess"]);
  check("everything: the exam is a test on its day", all.r.items[0].sub, "Fri, Dec 4 · Test · today · AP Human Geog A");
  check("tests: the exam event counts", titles((await go({ type: "test" })).r), ["Unit 3 Exam"]);
  check("school calendar only: no Schoology read", (await go({ source: "school_calendar", type: "event" })).reads, []);
  check("schoology only", titles((await go({ source: "schoology", when: "this_week" })).r), ["Unit 3 Exam", "HW 5.1 Exponentials", "Spanish Club"]);
  check("one class: Schoology's, for that class", titles((await go({ class: "spanish", when: "this_month" })).r), ["Spanish Club"]);
  const xmas = await go({ date: "Dec 25" });
  check("one day: inside a break, no school", [xmas.r.head, xmas.r.items.map((x) => x.title), xmas.r.facts.at(-1)], ["On your calendar on Fri, Dec 25, soonest first (1)", ["Winter Recess"], "No school on Fri, Dec 25: it's a day off on the school calendar."]);
  check("one day: a weekday with nothing off is a school day", (await go({ date: "2026-12-15" })).r.facts.at(-1), "Tue, Dec 15 isn't a day off on the school calendar, so it's a school day.");
  check("one day: a weekday name is the next one", (await go({ date: "monday" })).r.facts.at(-1), "Mon, Dec 7 isn't a day off on the school calendar, so it's a school day.");
  check("one day: a weekend", (await go({ date: "Dec 6" })).r.facts.at(-1), "Sun, Dec 6 is a weekend.");
  check("needs the calendar box", (await go({}, ALL)).r.head.startsWith('Ask A.I. isn\'t allowed to read this: "Read your calendar"'), true);
}

console.log("\nfind_files: every file");
{
  const D = Date.UTC(2026, 11, 3, 15);
  const rows = [{ app: "canva" as const, name: "Vocab poster", from: "sheet0.pdf", section: "13", assignment: "1301", ext: "", createdAt: D - 86_400_000, editedAt: D }];
  const go = async (args: Record<string, unknown>, perms: readonly string[] = [...ALL, "files", "drafts"]) => { const { ctx, rd } = mk(perms); (ctx as any).drafts = async () => rows; return runTool("find_files", args, ctx, rd); };
  const any = await go({});
  check("files: class files and drafts together", [any.items.some((x) => x.title === "syllabus.pdf"), any.items.some((x) => x.title === "Vocab poster"), any.facts[0]], [true, true, "Searched class files and Canva and Google Drive drafts."]);
  check("files: Canva's are the drafts", (await go({ app: "canva" })).items.map((x) => [x.title, x.sub]), [["Vocab poster", "Canva design · Spanish 2A · edited Dec 3"]]);
  check("files: drafts off, class files only", (await go({}, [...ALL, "files"])).items.some((x) => x.title === "Vocab poster"), false);
  check("files: drafts asked for but off says so", (await go({ from: "drafts" }, [...ALL, "files"])).facts[0].startsWith("Drafts weren't shared"), true);
}

console.log("\ngrading periods (Dec 2026): the current one, as the pages show, or the one the question names");
{
  // a student whose school has Semester 1 with Q1 and Q2 in it, and a whole-course grade; today (Dec 4) is in Q2
  const U2 = "888", before = globalThis.fetch;
  const GP: Record<string, unknown> = { "10": { id: "10", title: "Semester 1", start: "2026-08-15", end: "2027-01-15", parent: "0" },
    "11": { id: "11", title: "Q1", start: "2026-08-15", end: "2026-10-15", parent: "10" }, "12": { id: "12", title: "Q2", start: "2026-10-16", end: "2027-01-15", parent: "10" } };
  const BY: Record<string, Record<string, number>> = { "21": { p10: 88, p11: 92, p12: 84, final: 88 }, "22": { p10: 71, p11: 75, p12: 68, final: 71 } };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    if (u.pathname === `/v1/users/${U2}/sections`) { seen.push(u.pathname); return json({ section: [{ id: "21", course_title: "Hon Biology", section_title: "S1", grading_periods: [10, 11, 12] }, { id: "22", course_title: "Chemistry", section_title: "S1", grading_periods: [10, 11, 12] }] }); }
    if (u.pathname === `/v1/users/${U2}/grades`) { seen.push(u.pathname); return json({ section: Object.entries(BY).map(([sid, g]) => ({ section_id: sid,
      final_grade: Object.entries(g).map(([period_id, grade]) => ({ period_id, grade })),
      period: ["p11", "p12"].map((pid) => ({ period_id: pid, period_title: GP[pid.slice(1)] && (GP[pid.slice(1)] as any).title, assignment: [] })) })) }); }
    const gp = u.pathname.match(/^\/v1\/gradingperiods\/(\d+)$/);
    if (gp) { seen.push(u.pathname); return GP[gp[1]] ? json(GP[gp[1]]) : json({}, 404); }
    return before(input, init);
  }) as typeof fetch;
  const mk2 = (perms: readonly string[] = ALL) => {
    const ctx = { messages: false, creds: { key: "k", secret: "s", token: "t", tokenSecret: "ts", trace: [] as TraceEntry[] } as any, uid: U2, perms: perms as any, now: Date.UTC(2026, 11, 4, 9), patient: <T,>(f: () => Promise<T>) => f() };
    return { ctx, rd: reader(ctx) };
  };
  const go = async (args: Record<string, unknown>, tool = "list_classes", perms: readonly string[] = ALL) => { const { ctx, rd } = mk2(perms); return runTool(tool as any, args, ctx, rd); };
  const now1 = await go({});
  check("the current grading period's grades, as the pages show (Q2: today is in it, and it's shorter than Semester 1)", [now1.items.map((x) => x.sub), now1.facts.includes("These grades are for Q2, the current grading period.")], [["Current grade B (84%)", "Current grade D+ (68%)"], true]);
  check("the grading periods' names and dates are read (under Read your grades)", now1.reads.filter((r) => /gradingperiods/.test(r.path)).length >= 2, true);
  const q1 = await go({ class: "biology", term: "Q1" });
  check("Q1: that grading period's grade, said by our code", [q1.items[0].sub, q1.answer], ["Q1 grade A- (92%)", "You got an A- (92%) in Hon Biology for Q1."]);
  check("fall is semester 1 (still going: have, not got)", (await go({ class: "biology", term: "fall" })).answer, "You have a B+ (88%) in Hon Biology for Semester 1.");
  check("1st quarter is Q1", (await go({ class: "chemistry", term: "1st quarter" })).answer, "You got a C (75%) in Chemistry for Q1.");
  check("last quarter: the one that ended last (Q1)", (await go({ class: "chemistry", term: "last quarter" })).answer, "You got a C (75%) in Chemistry for Q1.");
  check("the whole year: the whole course", (await go({ class: "chemistry", term: "whole year" })).answer, "You have a C- (71%) in Chemistry for the whole course.");
  check("this semester: the semester going on now (not the current quarter)", (await go({ class: "chemistry", term: "this semester" })).answer, "You have a C- (71%) in Chemistry for Semester 1.");
  check("this quarter: the current one", (await go({ class: "chemistry", term: "this quarter" })).answer, "You have a D+ (68%) in Chemistry for Q2.");
  const sp = await go({ class: "chemistry", term: "spring" });
  check("a grading period the school doesn't have: said, with the ones it has", [sp.head, sp.facts[0]], ['No grading period matches "spring".', "The grading periods are: Semester 1, Q1, Q2, Whole course."]);
  const gpa = await go({ term: "Q1" }, "get_gpa", ["courses", "grades", "gpa"]);
  check("the GPA for a grading period", gpa.answer?.startsWith("Your Q1 GPA is 2.85"), true);
  check("the current GPA, from the current grading period's letters", (await go({}, "get_gpa", ["courses", "grades", "gpa"])).answer?.startsWith("Your GPA is 2.15"), true);
  globalThis.fetch = before;
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
