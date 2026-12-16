// Grading terms (src/terms.ts) and each class's grade in each term (src/adapt.ts adaptCourses).
import { adaptTerms, aliasWork, currentTerm, loadTerms, mergeTerms, periodIdsOf, periodNames, periodSummary, periodTitleIn, termAliases, termScope, type Term } from "../src/terms.ts";
import { adaptCourses, adaptRecentGrades, adaptSchoologyGradebook, addHistoryTitles } from "../src/adapt.ts";

let passed = 0, failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) console.log(`        expected: ${JSON.stringify(want)}\n        actual:   ${JSON.stringify(got)}`);
}
const at = (d: string) => Date.parse(d + "T12:00:00Z");
const term = (id: string, start: string, end: string, kids: string[] = []): Term => ({ id, title: id, start, end, kids });

console.log("the current term, by date");
{
  const S1 = term("pS1", "2026-08-20", "2027-01-15", ["pQ1", "pQ2"]), Q1 = term("pQ1", "2026-08-20", "2026-10-23"), Q2 = term("pQ2", "2026-10-26", "2027-01-15");
  const S2 = term("pS2", "2027-01-19", "2027-06-04", ["pQ3", "pQ4"]), Q3 = term("pQ3", "2027-01-19", "2027-03-26"), Q4 = term("pQ4", "2027-03-29", "2027-06-04");
  const year = [S1, Q1, Q2, S2, Q3, Q4];
  check("first day of school: Q1 (the quarter, not its semester)", currentTerm(year, undefined, at("2026-08-20")), "pQ1");
  check("mid Q1", currentTerm(year, undefined, at("2026-09-15")), "pQ1");
  check("last day of Q1 (the whole day counts)", currentTerm(year, undefined, Date.parse("2026-10-23T23:30:00Z")), "pQ1");
  check("the weekend between Q1 and Q2: Q1, the one that just ended", currentTerm(year, undefined, at("2026-10-24")), "pQ1");
  check("first day of Q2", currentTerm(year, undefined, at("2026-10-26")), "pQ2");
  check("winter break inside Q2", currentTerm(year, undefined, at("2026-12-28")), "pQ2");
  check("between semesters: Q2, which just ended", currentTerm(year, undefined, at("2027-01-17")), "pQ2");
  check("first day of S2: Q3", currentTerm(year, undefined, at("2027-01-19")), "pQ3");
  check("Q4", currentTerm(year, undefined, at("2027-05-01")), "pQ4");
  check("summer: Q4, the last one", currentTerm(year, undefined, at("2027-07-10")), "pQ4");
  check("before the year starts: Q1, the first one", currentTerm(year, undefined, at("2026-08-01")), "pQ1");
  check("the weekend between Q3 and Q4", currentTerm(year, undefined, at("2027-03-27")), "pQ3");
  check("a semester whose quarters have no dates: the semester", currentTerm([S1, { ...Q1, start: "", end: "" }], undefined, at("2026-09-15")), "pS1");
  check("semesters only: S2 in March", currentTerm([S1, S2], undefined, at("2027-03-01")), "pS2");
  check("trimesters in order", currentTerm([term("pT1", "2026-09-01", "2026-11-30"), term("pT2", "2026-12-01", "2027-03-05"), term("pT3", "2027-03-08", "2027-06-10")], undefined, at("2026-12-01")), "pT2");
  // the sandbox's case: a test term inside Fall's dates, but over
  const fall = term("p1179188", "2026-09-01", "2026-12-31"), q1 = term("p1180522", "2026-09-01", "2026-10-31");
  check("Fall now that the shorter test term is over", currentTerm([fall, q1], undefined, at("2026-12-01")), "p1179188");
  check("the shorter test term while it's on", currentTerm([fall, q1], undefined, at("2026-10-15")), "p1180522");
  // days are the student's: the evening before a term starts (already the next day in UTC) is still the term before
  check("the evening before Q2 in Los Angeles (already Q2's first day in UTC): Q1", currentTerm([Q1, Q2], undefined, Date.parse("2026-10-26T05:00:00Z"), "America/Los_Angeles"), "pQ1");
  check("the same moment in London: Q2", currentTerm([Q1, Q2], undefined, Date.parse("2026-10-26T05:00:00Z"), "Europe/London"), "pQ2");
  check("Q2's first morning in Los Angeles: Q2", currentTerm([Q1, Q2], undefined, Date.parse("2026-10-26T16:00:00Z"), "America/Los_Angeles"), "pQ2");
  check("an unknown zone: UTC days", currentTerm([Q1, Q2], undefined, Date.parse("2026-10-26T05:00:00Z"), "Not/AZone"), "pQ2");
  check("dates with no terms dated: the newest grade's term", currentTerm([term("pA", "", ""), term("pB", "", "")], new Map([["pA", 5], ["pB", 9]]), at("2026-10-01")), "pB");
  check("no dates, no grades: the last listed", currentTerm([term("pA", "", ""), term("pB", "", "")], new Map(), at("2026-10-01")), "pB");
}

console.log("terms from a grades payload (shaped like the sandbox's)");
const row = (id: number, grade: number, max: number, ts: number, cat = 1) => ({ assignment_id: id, grade, max_points: max, exception: 0, timestamp: ts, category_id: cat });
const grades = [
  {
    section_id: "8635729648",
    period: [
      { period_id: "p1180522", period_title: "Averages test Q1", assignment: [row(1, 18, 20, 1790000000), row(2, 30, 50, 1790100000), row(3, 7, 10, 1790200000)] },
      { period_id: "p1179188", period_title: "Fall", assignment: [row(4, 20, 20, 1793000000), row(5, 95, 100, 1793100000), row(6, 9, 10, 1793200000)] },
    ],
    final_grade: [{ period_id: "p1179188", grade: 93.82, weight: 50 }, { period_id: "p1180522", grade: 85.25, weight: 50 }, { period_id: "final", grade: 89.53 }],
    grading_category: [{ id: 1, weight: 0 }],
  },
  { section_id: "8635722246", period: [{ period_id: "p1179188", period_title: "Fall", assignment: [row(7, 88, 100, 1793300000)] }], final_grade: [{ period_id: "p1179188", grade: 84.56 }, { period_id: "final", grade: 84.56 }] },
];
const info = new Map<string, any>([["1179188", { id: 1179188, title: "Fall", start: "2026-09-01", end: "2026-12-31", parent: "0" }], ["1180522", { id: 1180522, title: "Averages test Q1", start: "2026-09-01", end: "2026-10-31", parent: "0" }]]);
{
  check("period ids from classes and grades, plain", periodIdsOf([{ grading_periods: [1179188] }], grades).sort(), ["1179188", "1180522"]);
  const T = adaptTerms(grades, info, at("2026-12-01"));
  check("terms in date order (the longer first on the same start), then the whole course", T.TERMS.map((t) => [t.id, t.title, t.start, t.end]), [["p1179188", "Fall", "2026-09-01", "2026-12-31"], ["p1180522", "Averages test Q1", "2026-09-01", "2026-10-31"], ["final", "Whole course", "", ""]]);
  check("current: Fall", T.TERM, "p1179188");
  check("in October: the test term", adaptTerms(grades, info, at("2026-10-10")).TERM, "p1180522");
  check("no dates from Schoology: titles from the grades, current by newest grade", (({ TERMS, TERM }) => [TERMS.map((t) => t.title), TERM])(adaptTerms(grades, new Map(), at("2026-12-01"))), [["Averages test Q1", "Fall", "Whole course"], "p1179188"]);
  check("one term: no picker", adaptTerms([grades[1]], info, at("2026-12-01")), { TERMS: [], TERM: "p1179188" });

  const { COURSES, HISTORY } = adaptCourses([{ id: "8635729648", course_title: "Algebra 2A" }, { id: "8635722246", course_title: "English 101" }], grades, { terms: T.TERMS, term: T.TERM });
  const alg = COURSES[0];
  check("class grade: Fall's (not the first listed, not the whole course)", [alg.pct, alg.grade], [93.82, "A"]);
  check("each term's grade", Object.fromEntries(Object.entries(alg.terms!).map(([k, v]) => [k, v.pct])), { p1179188: 93.82, p1180522: 85.25, final: 89.53 });
  check("the chart: Fall's scores only", HISTORY["8635729648"].points, [100, 95, 90]);
  check("the test term's chart", alg.terms!.p1180522.history.points, [90, 60, 70]);
  check("whole course chart: everything (last 5)", alg.terms!.final.history.points, [60, 70, 100, 95, 90]);
  check("a past term isn't projected", [alg.terms!.p1180522.predictedPct, alg.terms!.p1180522.trend], [85.25, "flat"]);
  check("English isn't in the test term: no grade there", [COURSES[1].terms!.p1180522.none, COURSES[1].terms!.p1180522.grade], [true, "—"]);
  check("English's Fall grade", COURSES[1].pct, 84.56);
  addHistoryTitles(HISTORY, { "8635729648": [{ id: "4", title: "HW 3.1" }, { id: "1", title: "HW 1.3" }] }, COURSES);
  check("chart titles in the current term and in another", [HISTORY["8635729648"].titles![0][0], alg.terms!.p1180522.history.titles![0][0]], ["HW 3.1", "HW 1.3"]);
  check("the current term's chart is the same one (titled once)", alg.terms!.p1179188.history === HISTORY["8635729648"], true);

  const none = adaptCourses([{ id: "8635729648" }], grades);
  check("no terms given: as before (the first reported grade)", [none.COURSES[0].pct, "terms" in none.COURSES[0]], [93.82, false]);

  const gb = adaptSchoologyGradebook({ categories: null, gradeEntry: grades[0], assignments: [{ id: "1", title: "HW 1.3", max_points: 20, grading_period: "1180522" }, { id: "9", title: "Unit 4 Quiz", max_points: 50, grading_period: "1179188" }] });
  const rows = gb.categories.flatMap((c) => c.assignments);
  check("gradebook rows carry their term (graded, ungraded, and graded work the list missed)", rows.map((r) => [r.id, r.gp]), [["1", "p1180522"], ["2", "p1180522"], ["3", "p1180522"], ["4", "p1179188"], ["5", "p1179188"], ["6", "p1179188"], ["9", "p1179188"]]);
  const rg = adaptRecentGrades(grades, { "8635729648": [{ id: "1", title: "HW 1.3" }, { id: "5", title: "Test" }] }, 1793300000 * 1000);
  check("recent grades carry their term", rg.map((g) => [g.id, g.gp]), [["5", "p1179188"], ["1", "p1180522"]]);
}

console.log("a semester and its quarters");
{
  const g = [{ section_id: "1", period: [{ period_id: "p11", period_title: "Q1", assignment: [row(1, 9, 10, 1790000000)] }, { period_id: "p12", period_title: "Q2", assignment: [row(2, 7, 10, 1793000000)] }], final_grade: [{ period_id: "p11", grade: 90 }, { period_id: "p12", grade: 70 }, { period_id: "p10", grade: 80 }, { period_id: "final", grade: 80 }] }];
  const inf = new Map<string, any>([["10", { title: "Semester 1", start: "2026-08-20", end: "2027-01-15", parent: "0" }], ["11", { title: "Q1", start: "2026-08-20", end: "2026-10-23", parent: "10" }], ["12", { title: "Q2", start: "2026-10-26", end: "2027-01-15", parent: 10 }]]);
  const T = adaptTerms(g, inf, at("2026-12-01"));
  check("the semester lists its quarters", T.TERMS.map((t) => [t.id, t.kids]), [["p10", ["p11", "p12"]], ["p11", []], ["p12", []], ["final", []]]);
  check("current: Q2", T.TERM, "p12");
  check("the semester's work is both quarters'", [...termScope(T.TERMS, "p10")!].sort(), ["p10", "p11", "p12"]);
  check("the whole course: every term", termScope(T.TERMS, "final"), null);
  const c = adaptCourses([{ id: "1" }], g, { terms: T.TERMS, term: T.TERM }).COURSES[0];
  check("semester grade and chart", [c.terms!.p10.pct, c.terms!.p10.history.points], [80, [90, 70]]);
  check("Q2's", [c.pct, c.terms!.p12.history.points], [70, [70]]);
}

console.log("an assignment's grading period");
{
  check("name and dates", periodSummary({ id: 61209901, title: " Fall Semester 2026 ", start: "2026-08-24 00:00:00", end: "2026-12-19" }), { title: "Fall Semester 2026", start: "2026-08-24", end: "2026-12-19" });
  check("no dates: the name alone", periodSummary({ title: "Q2" }), { title: "Q2", start: "", end: "" });
  check("no name: nothing", [periodSummary({ start: "2026-08-24" }), periodSummary(undefined)], [null, null]);
  check("a long name is cut", periodSummary({ title: "x".repeat(90) })!.title.length, 60);
  const gs = [{ section_id: "1", period: [{ period_id: "p11", period_title: " HS-Fall: 2026-08-17 - 2026-12-18 ", assignment: [] }] }, { section_id: "2", period: { period_id: 12, period_title: "Q2" } }];
  check("the name from the class's grades", periodTitleIn(gs, "1", "11"), "HS-Fall: 2026-08-17 - 2026-12-18");
  check("one period as a bare object, numeric id", periodTitleIn(gs, "2", "12"), "Q2");
  check("another class's period isn't used", periodTitleIn(gs, "2", "11"), "");
  check("no grades: nothing", [periodTitleIn(null, "1", "11"), periodTitleIn([], "1", "11")], ["", ""]);
}

console.log("teachers' own copies of a term");
{
  // Biology uses the school's Q1/Q2 (21, 22); Chinese its teacher's copies (31, 32), same days; the semester is 20
  const info = new Map<string, any>([
    ["20", { title: "Fall Semester", start: "2026-08-24", end: "2026-12-19", parent: "0" }],
    ["21", { title: "Q1", start: "2026-08-24", end: "2026-10-23", parent: "20" }],
    ["22", { title: "Q2", start: "2026-10-26", end: "2026-12-19", parent: "20" }],
    ["31", { title: "Quarter 1", start: "2026-08-24 00:00:00", end: "2026-10-23", parent: "20" }],
    ["32", { title: "Quarter 2", start: "2026-10-26", end: "2026-12-19", parent: 20 }],
  ]);
  const g = [
    { section_id: "1", period: [{ period_id: "p21", period_title: "Q1", assignment: [row(1, 9, 10, 1790000000)] }, { period_id: "p22", period_title: "Q2", assignment: [row(2, 8, 10, 1795000000)] }], final_grade: [{ period_id: "p21", grade: 90 }, { period_id: "p22", grade: 80 }, { period_id: "final", grade: 85 }] },
    { section_id: "2", period: [{ period_id: "p31", period_title: "Quarter 1", assignment: [row(3, 7, 10, 1790000000)] }, { period_id: "p32", period_title: "Quarter 2", assignment: [row(4, 10, 10, 1795000000)] }], final_grade: [{ period_id: "p31", grade: 70 }, { period_id: "p32", grade: 100 }, { period_id: "final", grade: 85 }] },
  ];
  check("same days: one term (the lower id kept)", [...termAliases(g, info).entries()], [["31", "21"], ["32", "22"]]);
  const m = mergeTerms(g, info);
  check("Chinese's grades filed under the kept ids", m.grades[1].period.map((p: any) => [p.period_id, p.assignment.length]), [["p21", 1], ["p22", 1]]);
  check("and its term grades", m.grades[1].final_grade.map((f: any) => [f.period_id, f.grade]), [["p21", 70], ["p22", 100], ["final", 85]]);
  check("the copies' details are dropped", [...m.info.keys()], ["20", "21", "22"]);
  const T = adaptTerms(m.grades, m.info, at("2026-12-01"));
  check("the menu: each quarter once", T.TERMS.map((t) => [t.id, t.title]), [["p20", "Fall Semester"], ["p21", "Q1"], ["p22", "Q2"], ["final", "Whole course"]]);
  check("current: Q2", T.TERM, "p22");
  const c = adaptCourses([{ id: "1" }, { id: "2" }], m.grades, { terms: T.TERMS, term: T.TERM }).COURSES;
  check("both classes have a Q2 grade", c.map((x: any) => [x.pct, x.terms.p22.pct, x.terms.p21.pct]), [[80, 80, 90], [100, 100, 70]]);
  check("assignments follow", aliasWork([{ id: "a", grading_period: "32" }, { id: "b", grading_period: "22" }, { id: "c" }], m.alias), [{ id: "a", grading_period: "22" }, { id: "b", grading_period: "22" }, { id: "c" }]);
  check("no copies: unchanged", mergeTerms(g.slice(0, 1), new Map([...info].slice(0, 3))).grades === g.slice(0, 1) || mergeTerms(g.slice(0, 1), new Map([...info].slice(0, 3))).alias.size === 0, true);
  // no dates from Schoology: the same name is one term; different names stay apart
  const named = [{ section_id: "1", period: [{ period_id: "p41", period_title: "Q1", assignment: [] }] }, { section_id: "2", period: [{ period_id: "p51", period_title: " q1 ", assignment: [] }, { period_id: "p52", period_title: "Q2", assignment: [] }] }];
  check("no dates: by name", [...termAliases(named, new Map()).entries()], [["51", "41"]]);
  check("ids compared as numbers", [...termAliases([{ period: [{ period_id: "p100", period_title: "Q1" }, { period_id: "p99", period_title: "Q1" }] }], new Map()).entries()], [["100", "99"]]);
  check("names by term id", periodNames(m.grades), { p21: "Q1", p22: "Q2" });

  // loadTerms: the same steps in one call (the bundle, the live grade check and Ask A.I. all use it)
  const asked: string[][] = [];
  const L = await loadTerms(g, [], async (ids) => { asked.push([...ids].sort()); return info; }, at("2026-12-01"));
  check("loadTerms: looks up every term once", asked, [["21", "22", "31", "32"]]);
  check("loadTerms: same list and current term as the steps one by one", [L.TERMS, L.TERM], [T.TERMS, T.TERM]);
  check("loadTerms: same merged grades and copies", [L.grades, [...L.alias]], [m.grades, [...m.alias]]);
  let calls = 0;
  const one = await loadTerms([{ section_id: "1", period: [{ period_id: "p21", period_title: "Q1", assignment: [] }], final_grade: [{ period_id: "p21", grade: 90 }] }], [], async () => { calls++; return info; }, at("2026-12-01"));
  check("loadTerms: one term asks Schoology nothing and has no picker", [calls, one.TERMS, one.TERM], [0, [], "p21"]);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
