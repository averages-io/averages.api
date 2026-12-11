// The predicted grade (src/adapt.ts projectGrade).
import { adaptCourses, gradeOdds, projectGrade, smoothed } from "../src/adapt.ts";

let passed = 0, failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) console.log(`        expected: ${JSON.stringify(want)}\n        actual:   ${JSON.stringify(got)}`);
}
const T0 = 1790000000;
type R = [number, number, string?];   // earned, possible, category
const entry = (rows: R[], cats?: { id: string; weight: number }[], reported?: number) => ({
  final_grade: [{ period_id: "p1", grade: reported ?? null }],
  grading_category: cats ?? [],
  period: [{ period_id: "p1", assignment: rows.map(([e, p, c], i) => ({ assignment_id: String(100 + i), grade: e, max_points: p, category_id: c ?? "", timestamp: T0 + i * 86400 })) }],
});
const run = (rows: R[], cats?: { id: string; weight: number }[], reported?: number) => projectGrade({ gradeEntry: entry(rows, cats, reported), assignments: undefined, reportedPct: reported ?? null });

console.log("basics");
check("fewer than 3 scores: none", run([[9, 10], [8, 10]]), null);
check("steady 90s: stays 90, flat", run([[9, 10], [18, 20], [45, 50], [90, 100]], undefined, 90), { predictedPct: 90, trend: "flat" });
{
  const up = run([[6, 10], [6, 10], [7, 10], [9, 10], [10, 10], [10, 10]], undefined, 80)!;
  check("getting better: predicted above the grade", [up.trend, up.predictedPct > 80], ["up", true]);
  const down = run([[10, 10], [10, 10], [9, 10], [7, 10], [6, 10], [5, 10]], undefined, 78)!;
  check("slipping: predicted below the grade", [down.trend, down.predictedPct < 78], ["down", true]);
}
{
  // a 5-point quiz zero barely matters next to 100-point tests; as equal percentages it looked like a collapse
  const r = run([[95, 100], [92, 100], [94, 100], [0, 5]], undefined, 89)!;
  check("one small zero doesn't sink it", r.predictedPct >= 88, true);
}
console.log("\ncategories and weights");
{
  const cats = [{ id: "hw", weight: 30 }, { id: "test", weight: 70 }];
  // homework always perfect, tests sliding: the 70% category drives it down
  const r = run([[10, 10, "hw"], [80, 100, "test"], [10, 10, "hw"], [72, 100, "test"], [10, 10, "hw"], [64, 100, "test"]], cats, 81)!;
  check("weighted: sliding tests pull it down", [r.trend, r.predictedPct < 81], ["down", true]);
  // a category with weight 0 (not counted by the class) doesn't move it
  const z = run([[9, 10, "hw"], [9, 10, "hw"], [9, 10, "hw"], [0, 100, "extra"]], [{ id: "hw", weight: 100 }, { id: "extra", weight: 0 }], 90)!;
  check("work in an unweighted category doesn't count", z.predictedPct, 90);
}
console.log("\nanchored to Schoology's grade");
{
  // Schoology says 93 (maybe a dropped score we can't see); steady work: the prediction keeps 93, not our 90
  const r = run([[9, 10], [9, 10], [9, 10], [9, 10]], undefined, 93)!;
  check("keeps Schoology's number when nothing's changing", r, { predictedPct: 93, trend: "flat" });
  const n = run([[9, 10], [9, 10], [9, 10]])!;
  check("no reported grade: its own", n.predictedPct, 90);
}
console.log("\nlisted work still to come");
{
  const rows: R[] = [[4, 10], [5, 10], [5, 10], [10, 10], [10, 10], [10, 10], [10, 10], [10, 10], [10, 10], [10, 10]];
  const near = run(rows, undefined, 84)!;
  const far = projectGrade({ gradeEntry: entry(rows, undefined, 84), reportedPct: 84, assignments: [{ id: "900", max_points: 200 }] })!;
  check("lots of work left: more room to move", far.predictedPct > near.predictedPct, true);
  const gone = projectGrade({ gradeEntry: entry(rows, undefined, 84), reportedPct: 84, assignments: [{ id: "900", max_points: 200, count_in_grade: "0" }, { id: "901", max_points: 50, published: "0" }] })!;
  check("work that doesn't count or isn't out yet: ignored", gone.predictedPct, near.predictedPct);
}
console.log("\ndamped smoothing (the momentum)");
{
  check("steady scores: the same rate", Math.round(smoothed([{ e: 9, p: 10 }, { e: 18, p: 20 }, { e: 45, p: 50 }]) * 1000) / 1000, 0.9);
  const up = smoothed([{ e: 6, p: 10 }, { e: 7, p: 10 }, { e: 8, p: 10 }, { e: 9, p: 10 }]);
  check("climbing: ahead of the average, but not past what's believable", [up > 0.8, up < 1], [true, true]);
  // a long climb: the damped trend stops it running away
  check("a long climb stays under 120%", smoothed(Array.from({ length: 30 }, (_, i) => ({ e: 40 + i * 3, p: 100 }))) <= 1.2, true);
  check("a 5-point quiz barely moves it", Math.abs(smoothed([{ e: 90, p: 100 }, { e: 92, p: 100 }, { e: 91, p: 100 }, { e: 0, p: 5 }]) - 0.91) < 0.03, true);
}
console.log("\ngrade odds (Plus)");
{
  const odds = (rows: R[], reported: number, cats?: { id: string; weight: number }[]) => gradeOdds({ gradeEntry: entry(rows, cats, reported), assignments: undefined, reportedPct: reported });
  check("fewer than 3 scores: none", odds([[9, 10], [8, 10]], 85), null);
  const steady = odds([[85, 100], [84, 100], [86, 100], [85, 100], [84, 100], [86, 100]], 85)!;
  const swingy = odds([[70, 100], [100, 100], [70, 100], [100, 100], [70, 100], [100, 100]], 85)!;
  check("steady: a narrow range around the grade", [steady.low <= 85, steady.high >= 85, steady.high - steady.low <= 3], [true, true, true]);
  check("swingy, same average: a much wider range", swingy.high - swingy.low > (steady.high - steady.low) * 3, true);
  check("steady: B is the most likely letter", steady.letters[0][0], "B");
  check("the chances add up to 100 at most, most likely first, none under 3%",
    [swingy.letters.reduce((n, x) => n + x[1], 0) <= 100, swingy.letters.every((x, i, a) => !i || a[i - 1][1] >= x[1]), swingy.letters.every((x) => x[1] >= 3)], [true, true, true]);
  check("the same scores give the same odds", JSON.stringify(odds([[70, 100], [100, 100], [70, 100], [100, 100]], 85)), JSON.stringify(odds([[70, 100], [100, 100], [70, 100], [100, 100]], 85)));
  const p = run([[70, 100], [100, 100], [70, 100], [100, 100], [70, 100], [100, 100]], undefined, 85)!;
  check("the predicted grade sits inside the range", p.predictedPct >= swingy.low && p.predictedPct <= swingy.high, true);
  const all = odds([[10, 10], [20, 20], [100, 100]], 100)!;
  check("all perfect: A+", all.letters[0][0], "A+");
}
console.log("\nodds only when asked (Plus)");
{
  const g = Object.assign({ section_id: "7" }, entry([[85, 100], [84, 100], [86, 100]], undefined, 85));
  const off = adaptCourses([{ id: "7", course_title: "Biology" }], [g]).COURSES[0];
  const on = adaptCourses([{ id: "7", course_title: "Biology" }], [g], { odds: true }).COURSES[0];
  check("not asked: no odds", "odds" in off, false);
  check("asked: odds on the class", !!on.odds && on.odds.letters.length > 0, true);
  const none = adaptCourses([{ id: "8", course_title: "Art" }], [{ section_id: "8", period: [] }], { odds: true }).COURSES[0];
  check("no grades yet: no odds", "odds" in none, false);
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
