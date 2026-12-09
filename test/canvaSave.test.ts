// Save to Canva: the one Course Materials file a request names, checked before anything is read.
// Run: node --experimental-strip-types test/canvaSave.test.ts
import { parseSaveFile } from "../src/canvaSave.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

const F = { section: "11", kind: "document", parent: "22", file: "33" };
console.log("the file to save");
check("a document's file", parseSaveFile(F), F);
check("an assignment's file", parseSaveFile({ ...F, kind: "assignment" }), { ...F, kind: "assignment" });
check("only the four ids are kept", parseSaveFile({ ...F, extra: "x" }), F);
check("anything off is refused", [
  parseSaveFile(null), parseSaveFile("x"), parseSaveFile([F]),
  parseSaveFile({ ...F, file: "../x" }), parseSaveFile({ ...F, kind: "submission" }),
  parseSaveFile({ ...F, section: 11 }), parseSaveFile({ ...F, parent: "1".repeat(25) }),
], [null, null, null, null, null, null, null]);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
