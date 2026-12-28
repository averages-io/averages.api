/**
 * How each category is averaged (gradingRules), worked out from the averages Schoology gives a student: percents
 * averaged, or points added up, with or without the lowest dropped. And extra credit: work out of 0.
 *
 * Run: node --experimental-strip-types test/gradingRules.test.ts
 */
import { adaptAssignments, adaptSchoologyGradebook, gradedExtra, gradingRules } from "../src/adapt.ts";
import { gradeWith, neededIn } from "../src/askTools.ts";

let passed = 0, failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
  if (ok) passed++; else failed++;
}
const work = (cat: string, list: [number, number | null][], from = 1) => list.map(([grade, max], i) => ({ assignment_id: from + i, grade, max_points: max, category_id: cat, timestamp: 1000 + i, exception: 0 }));
const entry = (rows: any[], avgs: Record<string, number>, extra: object = {}) => ({
  section_id: "9", period: [{ period_id: "p1", assignment: rows }],
  final_grade: [{ period_id: "p1", grade: 80, grading_category: Object.entries(avgs).map(([category_id, grade]) => ({ category_id, grade })) }],
  grading_category: Object.keys(avgs).map((id) => ({ id, title: "Cat " + id, weight: 50 })), ...extra,
});
const rule = (e: any, id: string, cats: any[] = e.grading_category) => { const r = gradingRules(e, cats).get(id); return [!!r?.each, r?.drop ?? 0]; };

const TWO: [number, number][] = [[5, 10], [100, 100]];   // percents: 75; points: 95.45
check("percents averaged", rule(entry(work("1", TWO), { 1: 75 }), "1"), [true, 0]);
check("points added up", rule(entry(work("1", TWO), { 1: 95.45 }), "1"), [false, 0]);
check("the lowest dropped", rule(entry(work("1", [[2, 10], [8, 10], [90, 100]]), { 1: 85 }), "1"), [true, 1]);
check("the teacher's own setting wins", rule(entry(work("1", TWO), { 1: 75 }), "1", [{ id: "1", title: "Cat 1", weight: 100, calculation_type: 2 }]), [false, 0]);
check("neither fits exactly: the closer one", [rule(entry(work("1", TWO), { 1: 77 }), "1"), rule(entry(work("1", TWO), { 1: 93 }), "1")], [[true, 0], [false, 0]]);
check("no averages: points", rule({ ...entry(work("1", TWO), { 1: 0 }), final_grade: [] }, "1"), [false, 0]);

// extra credit comes back with no points possible, and adds on top
const EC = entry([...work("1", [[5, 10], [10, 10]]), { assignment_id: 7, grade: 5, max_points: null, category_id: "1", timestamp: 2000, exception: 0 }], { 1: 80 });
check("extra credit adds its points as percent", rule(EC, "1"), [true, 0]);
check("graded extra credit is known", [...gradedExtra([EC] as any)], ["9:7"]);
const list = [{ id: 1, title: "A", max_points: 10, grading_category: "1", published: 1 }, { id: 2, title: "B", max_points: 10, grading_category: "1", published: 1 }, { id: 7, title: "Bonus", max_points: 0, grading_category: "1", published: 1, due: "2026-12-01 23:59:00" }, { id: 8, title: "Ungraded bonus", max_points: 0, grading_category: "1", published: 1, due: "2026-12-01 23:59:00" }];
const book = adaptSchoologyGradebook({ categories: null, gradeEntry: EC as any, assignments: list as any });
check("the class page gets it apart from the scores", [book.extra?.map((x) => [x.id, x.score, x.points, x.cat]), book.categories[0]!.assignments.map((a) => a.id)], [[["7", 5, 0, "Cat 1"]], ["1", "2"]]);
check("the category says its rule and Schoology's average", [book.categories[0]!.each, Object.values(book.categories[0]!.avg ?? {})], [true, [80]]);
check("nothing extra: no list", "extra" in adaptSchoologyGradebook({ categories: null, gradeEntry: entry(work("1", TWO), { 1: 75 }) as any, assignments: list.slice(0, 2) as any }), false);
const due = adaptAssignments({ "9": list as any }, "UTC", Date.parse("2026-12-20T00:00:00Z"), "UTC", gradedExtra([EC] as any));
check("graded extra credit isn't overdue, ungraded still is", due.OVERDUE.map((a) => a.id), ["8"]);

// Ask A.I. counts a new score the same way
const hw = { id: "1", name: "HW", weight: 50, e: 1.5, p: 2, n: 2, each: true }, ts = { id: "2", name: "Tests", weight: 50, e: 80, p: 100, n: 1 };
check("one more score, percents averaged", Math.round(gradeWith([hw, ts], hw, 20, 20) * 100) / 100, 81.67);
check("one more score, points", Math.round(gradeWith([hw, ts], ts, 50, 100) * 100) / 100, 70);
const need = neededIn([hw, ts], hw, 80, 20);
check("what's needed gets there", Math.round(gradeWith([hw, ts], hw, need / 100 * 20, 20) * 1000) / 1000, 80);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
