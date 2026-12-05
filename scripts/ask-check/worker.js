// Ask A.I.'s checks (scripts/ask-check/run.mjs): the real POST /ai/ask route (src/index.ts) with the real Workers AI
// models; only Schoology is faked, as a made-up student. Every graded class is weighted by category, and each class's
// grade is worked out from its scores the way Schoology does, so grade math is checked against a grade that adds up.
// The clock is fixed at Friday, Dec 4, 2026, 9 AM (the student's time), so the expected answers don't drift.
import worker from "../../src/index.ts";
import { sealSession, SESSION_COOKIE } from "../../src/session.ts";
// (Workers read 0 for the time outside a request, so the shift is set at the first request; new Date() follows it too.)
const RealDate = Date, FAKE_NOW = RealDate.parse("2026-12-04T17:00:00Z");
let shift = null;
const fakeNow = () => RealDate.now() + (shift ?? 0);
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(fakeNow()); } static now() { return fakeNow(); } };
const SECRET = "probe-secret-probe-secret-probe-secret-0123456789";
// a new made-up student for each question, so the daily neuron allowance (counted per student) never stops the checks
let UID = "48151623", asked = 0;
const CLASSES = [
  ["9001", "AP Human Geog A"], ["9002", "Algebra 2A"], ["9003", "English 101"],
  ["9004", "Hon Biology"], ["9005", "Spanish 2A"], ["9006", "Stock Investing Club"],
];
const WORK = {
  "9001": [["Unit 1 Exam: Thinking Geographically", "2026-09-24", 51, 60], ["FRQ: Map Projections", "2026-09-30", 5, 7], ["Reading Check: Ch. 2", "2026-10-06", 9, 10], ["Unit 2 Exam: Population & Migration", "2026-10-27", 50, 60], ["Reading Check: Ch. 4", "2026-11-03", 9, 10], ["FRQ: Demographic Transition Model", "2026-11-04", 6, 7], ["Population Pyramid Project", "2026-11-17", 46, 50], ["Unit 3 Essay: Cultural Patterns", "2026-12-08", null, 40], ["Unit 3 Exam", "2026-12-16", null, 60]],
  "9002": [["HW 3.1 Polynomials", "2026-10-02", 10, 10], ["Quiz 3A", "2026-10-09", 18, 20], ["Unit 3 Test", "2026-10-23", 88, 100], ["HW 4.2 Rational Functions", "2026-11-06", 4, 10], ["Quiz 4A", "2026-11-13", 19, 20], ["Unit 4 Test", "2026-11-24", 95, 100], ["HW 5.1 Exponentials", "2026-12-07", null, 10]],
  "9003": [["Reading Quiz: Of Mice and Men Ch. 1-2", "2026-10-14", 18, 20], ["Reading Quiz: Of Mice and Men Ch. 3-4", "2026-10-17", 15, 20], ["Reading Quiz: Of Mice and Men Ch. 5-6", "2026-10-21", 0, 20], ["Literary Analysis Essay", "2026-11-10", 85, 100], ["Vocab Unit 6", "2026-11-20", 9, 20], ["Vocab Unit 7", "2026-11-30", "M", 20], ["Persuasive Essay: Final Draft", "2026-12-07", null, 100]],
  "9004": [["Lab Report: Microscopy", "2026-10-01", 36, 40], ["Unit 2 Test: Cells", "2026-10-15", 91, 100], ["Lab Report: Osmosis", "2026-11-05", 19, 40], ["Quiz: Cell Respiration", "2026-11-19", 23, 25], ["Lab Report: Photosynthesis", "2026-12-10", null, 40]],
  "9005": [["Prueba: Preterite vs. Imperfect", "2026-10-08", 31, 50], ["Examen: Unidad 3", "2026-10-23", 64, 100], ["Tarea: Vocabulario 4", "2026-11-12", 8, 10], ["Proyecto: Mi Familia", "2026-11-25", 45, 50], ["Vocab Worksheet", "2026-12-04", null, 20]],
  "9006": [["Pitch: A Stock to Watch", "2026-12-11", null, null]],
};
let sgyCalls = 0, slowLeft = 0;
// each graded class's categories, and which category each assignment is in (by its title)
const CATS = {
  "9001": [{ id: "c1", title: "Tests", weight: 60 }, { id: "c2", title: "Homework & Classwork", weight: 40 }],
  "9002": [{ id: "c3", title: "Tests & Quizzes", weight: 70 }, { id: "c4", title: "Homework", weight: 30 }],
  "9003": [{ id: "c5", title: "Essays", weight: 50 }, { id: "c6", title: "Quizzes", weight: 30 }, { id: "c7", title: "Vocabulary", weight: 20 }],
  "9004": [{ id: "c8", title: "Labs", weight: 40 }, { id: "c9", title: "Tests & Quizzes", weight: 60 }],
  "9005": [{ id: "c10", title: "Exams & Quizzes", weight: 50 }, { id: "c11", title: "Homework & Projects", weight: 50 }],
};
const CAT_OF = {
  "9001": (t) => (/Exam|FRQ/.test(t) ? "c1" : "c2"), "9002": (t) => (/Test|Quiz/.test(t) ? "c3" : "c4"),
  "9003": (t) => (/Essay/.test(t) ? "c5" : /Quiz/.test(t) ? "c6" : "c7"), "9004": (t) => (/Lab/.test(t) ? "c8" : "c9"),
  "9005": (t) => (/Prueba|Examen/.test(t) ? "c10" : "c11"),
};
/** The class's grade as Schoology works it out: each category's points, weighted (work with no score isn't counted). */
// the school's grading periods: Semester 1 (Aug 15 to Jan 15), with Q1 (to Oct 15) and Q2 in it; today (Dec 4) is in Q2
const GP = { "10": { id: "10", title: "Semester 1", start: "2026-08-15", end: "2027-01-15", parent: "0" },
  "11": { id: "11", title: "Q1", start: "2026-08-15", end: "2026-10-15", parent: "10" }, "12": { id: "12", title: "Q2", start: "2026-10-16", end: "2027-01-15", parent: "10" } };
const inQ = (q, due) => !q || (q === "p11" ? due <= "2026-10-15" : due > "2026-10-15");
function gradeOf(id, q = "") {
  const cats = CATS[id];
  if (!cats) return null;
  const per = Object.fromEntries(cats.map((c) => [c.id, { e: 0, p: 0 }]));
  for (const [title, due, got, of] of WORK[id]) { if (got === null || of === null || got === "M" || !inQ(q, due)) continue; const k = per[CAT_OF[id](title)]; k.e += got; k.p += of; }
  const used = cats.filter((c) => per[c.id].p > 0), W = used.reduce((s, c) => s + c.weight, 0);
  return W ? Math.round((used.reduce((s, c) => s + c.weight * (per[c.id].e / per[c.id].p), 0) / W) * 10000) / 100 : null;
}
const COMMENTS = { "90013": "Good use of the case study. Cite the map next time.", "90042": "Missing your data table and the conclusion. See me to fix it.", "90033": "Strong thesis! Work on your transitions." };
const DESC = { "90017": "Write a 3-4 page essay comparing cultural diffusion in two regions. Use at least 3 sources and follow the rubric linked below. Submit as a PDF.", "90018": "Covers Unit 3: culture, language, religion. 50 multiple choice + 2 FRQs.", "90035": "Final draft: 5 paragraphs, with a counterargument paragraph. MLA format." };
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...h } });
const T = (d) => Math.floor(Date.parse(d + "T15:00:00Z") / 1000);
// which assignments have attachments, and which were turned in (with a file)
const ATT = { "90011": 2, "90013": 1, "90016": 1, "90023": 1, "90042": 1, "90031": 1 };
const TURNED = { "90016": ["2026-11-16", "pyramid-final.pdf"], "90033": ["2026-11-10", "Literary Analysis - Of Mice and Men.docx"], "90040": ["2026-10-01", "microscopy-lab.docx"], "90042": ["2026-11-06", null], "90053": ["2026-11-24", "Mi Familia.pptx"] };
globalThis.fetch = async (input, init) => {
  const u = new URL(typeof input === "string" ? input : input.url);
  if (u.hostname !== "api.schoology.com") throw new Error("unexpected call " + u.hostname);
  sgyCalls++;
  const p = u.pathname;
  let m;
  if (p === `/v1/users/${UID}/sections`) return json({ section: CLASSES.map(([id, name]) => ({ id, course_title: name, section_title: "Section 1", course_code: name.slice(0, 4).toUpperCase(), grading_periods: [10, 11, 12] })) });
  if ((m = p.match(/^\/v1\/gradingperiods\/(\d+)$/))) return GP[m[1]] ? json(GP[m[1]]) : json({ error: "not found" }, 404);
  if (p === `/v1/users/${UID}/grades`) return json({ section: CLASSES.map(([id]) => ({ section_id: id,
    final_grade: [["p10", ""], ["p11", "p11"], ["p12", "p12"], ["final", ""]].filter(([, q]) => gradeOf(id, q) !== null).map(([period_id, q]) => ({ period_id, grade: gradeOf(id, q) })),
    ...(CATS[id] ? { grading_category: CATS[id] } : {}),
    period: ["p11", "p12"].map((pid) => ({ period_id: pid, period_title: GP[pid.slice(1)].title, assignment: WORK[id].map(([title, due, got, of], i) => !inQ(pid, due) ? { grade: null } : got === "M" ? { assignment_id: `${id}${i}`, grade: null, max_points: of, exception: 3 } : ({ assignment_id: `${id}${i}`, grade: got, max_points: of,
      timestamp: T(due) + 2 * 86400 + i * 3600, ...(CAT_OF[id] ? { category_id: CAT_OF[id](title) } : {}), ...(COMMENTS[`${id}${i}`] ? { comment: COMMENTS[`${id}${i}`], comment_status: "1" } : {}) })).filter((a) => a.grade !== null || a.exception) })) })) });
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/grading_categories$/))) return json({ grading_category: CATS[m[1]] ?? [] });
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/assignments\/(\d+)$/))) { const i = Number(m[2].slice(4)), w = WORK[m[1]]?.[i]; if (!w) return json({ error: "not found" }, 404);
    return json({ id: m[2], title: w[0], due: `${w[1]} 23:59:00`, max_points: w[3], allow_dropbox: "1", description: DESC[m[2]] ?? "", ...(ATT[m[2]] ? { attachments: { files: { file: [{ id: `${m[2]}0`, title: `${w[0].split(":")[0]} handout 1.pdf`, filename: "handout-1.pdf", filesize: 120000 }] }, links: { link: [{ title: "Rubric (Google Doc)", url: "https://docs.google.com/document/d/x" }] } } } : {}) }); }
  if ((m = p.match(/^\/v1\/messages\/inbox\/(\d+)$/))) return json({ message: m[1] === "3001" ? [
    { id: "3001", author_id: UID, author_name: "Alex Kim", message: "Hi Ms. Bennett, could I have one more day for the persuasive essay? I had a tournament this weekend.", last_updated: T("2026-12-02") },
    { id: "3001", author_id: "700903", author_name: "Ms. Bennett", message: "Yes, you can turn it in Wednesday. Just make sure the counterargument paragraph is in.", last_updated: T("2026-12-03") } ]
    : [{ id: m[1], author_id: "700904", author_name: "Mr. Chen", message: "Please bring the signed field trip form by Friday.", last_updated: T("2026-11-28") }] });
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/discussions$/))) return json({ discussion: m[1] === "9003" ? [{ id: "95001", title: "Discussion: Was George right?", due: "2026-12-09 23:59:00" }] : [] });
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/assignments$/))) {
    console.log("sgy assignments", m[1], "slowLeft", slowLeft);
    if (m[1] === "9003" && slowLeft > 0) { slowLeft--; return json({ error: "rate limited" }, 429, { "Retry-After": "2" }); }
    return json({ total: WORK[m[1]].length, assignment: WORK[m[1]].map(([title, due, , of], i) => { const id = `${m[1]}${i}`; return { id, title, due: `${due} 23:59:00`, max_points: of, allow_dropbox: "1", description: "",
      ...(ATT[id] ? { attachments: { files: { file: Array.from({ length: ATT[id] }, (_, k) => ({ id: `${id}${k}`, title: `${title.split(":")[0]} handout ${k + 1}.pdf`, filename: `handout-${k + 1}.pdf`, filesize: 120000, timestamp: T(due) - 7 * 86400 })) } } } : {}) }; }) });
  }
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/documents$/))) return json({ document: m[1] === "9001" ? [{ id: "77001", title: "Unit 3 Study Guide", attachments: { files: { file: [{ id: "88001", title: "Unit 3 Study Guide.pdf", filename: "Unit 3 Study Guide.pdf", filesize: 240000, timestamp: T("2026-12-01") }] } } }, { id: "77002", title: "Course Syllabus", attachments: { files: { file: [{ id: "88002", title: "AP HuG Syllabus.docx", filename: "AP HuG Syllabus.docx", filesize: 50000, timestamp: T("2026-08-20") }] } } }] : m[1] === "9004" ? [{ id: "77003", title: "Lab Safety Rules", attachments: { files: { file: [{ id: "88003", title: "Lab Safety.pdf", filename: "Lab Safety.pdf", filesize: 90000, timestamp: T("2026-08-25") }] } } }] : [] });
  if ((m = p.match(/^\/v1\/courses\/(\d+)\/folder\/0$/))) return json({ "folder-item": m[1] === "9001" ? [{ id: "501", title: "Unit 3: Culture", type: "folder" }, { id: "502", title: "Unit 2: Population", type: "folder" }] : [] });
  if (p === `/v1/users/${UID}/events`) return json({ event: [
    { id: "6001", title: "Unit 3 Essay: Cultural Patterns", start: "2026-12-08 23:59:00", all_day: "0", type: "assignment", assignment_id: "90017", section_id: "9001" },
    { id: "6002", title: "Lab Report: Photosynthesis", start: "2026-12-10 23:59:00", all_day: "0", type: "assignment", assignment_id: "90044", section_id: "9004" },
    { id: "6003", title: "Stock pitch day", start: "2026-12-11 15:30:00", all_day: "0", type: "event", section_id: "9006" },
    { id: "6004", title: "Unit 3 Exam", start: "2026-12-16 08:00:00", all_day: "1", type: "assessment", assignment_id: "90018", section_id: "9001" },
  ].filter((e) => e.start.slice(0, 10) >= u.searchParams.get("start_date") && e.start.slice(0, 10) <= u.searchParams.get("end_date")) });
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/events$/))) return json({ event: [] });
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/updates$/))) return json({ update: m[1] === "9001" ? [{ id: "4001", body: "Reminder: the Unit 3 essay is due Tuesday night. Use the rubric in Materials.", uid: "700901", display_name: "Ms. Rivera", created: T("2026-12-02") }] : m[1] === "9004" ? [{ id: "4002", body: "Photosynthesis lab moved to Thursday. Bring goggles!", uid: "700904", display_name: "Mr. Chen", created: T("2026-12-03") }] : [] });
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/enrollments$/))) { const t = { "9001": ["700901", "Ms. Rivera"], "9002": ["700902", "Mr. Okafor"], "9003": ["700903", "Ms. Bennett"], "9004": ["700904", "Mr. Chen"], "9005": ["700905", "Sra. Morales"], "9006": ["700906", "Mr. Patel"] }[m[1]]; return json({ enrollment: t ? [{ uid: t[0], admin: "1", status: "1", name_display: t[1] }] : [] }); }
  if ((m = p.match(/^\/v1\/users\/(7009\d\d)$/))) return json({ uid: m[1], primary_email: `t${m[1].slice(-2)}@school.example` });
  if (p === "/v1/messages/inbox") return json({ message: [
    { id: "3001", subject: "Re: essay extension", message: "Yes, you can turn it in Wednesday.", author_id: "700903", author_name: "Ms. Bennett", last_updated: T("2026-12-03"), message_status: "unread" },
    { id: "3002", subject: "Field trip form", message: "Please bring the signed form by Friday.", author_id: "700904", author_name: "Mr. Chen", last_updated: T("2026-11-28"), message_status: "read" } ] });
  if ((m = p.match(/^\/v1\/sections\/(\d+)\/submissions\/(\d+)\/(\d+)$/))) {
    const t = TURNED[m[2]];
    if (!t) return json({ error: "not found" }, 404);
    return json({ revision: [{ revision_id: `5${m[2]}`, uid: UID, created: T(t[0]), late: 0, draft: 0, ...(t[1] ? { attachments: { files: { file: [{ id: `6${m[2]}`, title: t[1], filename: t[1], filesize: 300000 }] } } } : {}) }] });
  }
  return json({ error: "not found" }, 404);
};
export default {
  async fetch(req, env, ctx) {
    if (shift === null) shift = FAKE_NOW - RealDate.now();
    UID = String(48151623 + asked++);
    const b = await req.json();
    sgyCalls = 0; slowLeft = b.slow ?? 0;
    const cookie = `${SESSION_COOKIE}=${await sealSession({ token: "t", tokenSecret: "s", key: "k", secret: "s", uid: UID }, SECRET)}`;
    const t0 = Date.now();
    const res = await worker.fetch(new Request("https://api.averages.io/ai/ask", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://app.averages.io" }, body: JSON.stringify({ question: b.question, perms: b.perms, history: b.history ?? [], lang: "en", useMessages: !!b.messages, ...(b.calendarDates ? { calendarDates: b.calendarDates } : {}) }) }), { ...env, SESSION_SECRET: SECRET, FEATURES_ON: "ai-ask" }, ctx);
    return json({ status: res.status, ms: Date.now() - t0, sgyCalls, body: await res.json() });
  },
};
