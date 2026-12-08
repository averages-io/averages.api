// Tests for the class comments under an assignment (src/comments.ts).
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/comments.test.ts

import { adaptClassComments, adaptClassComment } from "../src/comments.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`);
  }
}

const AT = Date.UTC(2026, 11, 1, 20, 0) / 1000;
const ME = "4242";
const list = adaptClassComments({ comment: [
  { id: 13, uid: 7001, comment: "Just your writing.", created: AT + 300, parent_id: 10, status: 1 },
  { id: 10, uid: 8001, comment: "Does the page count<br>include the poem?", created: AT, parent_id: 0, status: 1 },
  { id: 14, uid: 8002, comment: "Same question", created: AT + 400, parent_id: 13, status: 1 },
  { id: 15, uid: 8003, comment: "removed", created: AT + 500, status: 0 },
  { id: 16, uid: 8003, comment: "waiting", created: AT + 600, status: 3 },
  { id: 17, uid: 4242, comment: "mine, waiting", created: AT + 700, status: 3 },
  { id: 18, uid: 8004, comment: "", created: AT + 800 },
  { id: 19, uid: 8004, comment: "orphan reply", created: AT + 900, parent_id: 999 },
  { id: "x", uid: 8004, comment: "bad id" },
] }, ME, "America/Los_Angeles");

console.log("\nadaptClassComments");
check("oldest first; deleted, empty, bad ids and others' unapproved ones left out", list.map((c) => c.id), ["10", "13", "14", "17", "19"]);
check("line breaks kept", list[0].text, "Does the page count\ninclude the poem?");
check("a reply points at its comment", list[1].parent, "10");
check("a reply to a reply goes under the first comment", list[2].parent, "10");
check("my own comment awaiting approval shows, marked", [list[3].mine, list[3].pending], [true, true]);
check("a reply whose comment is gone becomes a comment of its own", list[4].parent, "");
check("times in the student's zone", list[0].when, "Dec 1, 12:00 PM");
check("a comment with no status counts as shown", adaptClassComment({ id: 1, uid: 2, comment: "hi" }, ME, "UTC")?.text, "hi");
check("an author that isn't an id is refused (unless it's the student)", [adaptClassComment({ id: 1, uid: "abc", comment: "hi" }, ME, "UTC"), adaptClassComment({ id: 1, uid: "r:me", comment: "hi" }, "r:me", "UTC")?.mine], [null, true]);
check("a comment can't be its own parent", adaptClassComment({ id: 5, uid: 2, comment: "hi", parent_id: 5 }, ME, "UTC")?.parent, "");

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
