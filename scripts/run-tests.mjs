// Runs every test/*.test.ts file, one after another, each in its own Node process (same flags as before), and
// prints one total at the end. Unlike a chain of `&&`, a failing file doesn't stop the rest from running.
//   npm test                 every file
//   npm test -- ask canva    only files whose name contains "ask" or "canva"
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const filters = process.argv.slice(2).map((s) => s.toLowerCase());
const files = readdirSync(join(root, "test"))
  .filter((f) => f.endsWith(".test.ts"))
  .filter((f) => !filters.length || filters.some((s) => f.toLowerCase().includes(s)))
  .sort();

if (!files.length) {
  console.error(`No test files match: ${filters.join(", ")}`);
  process.exit(1);
}

let passed = 0, failed = 0;
const broken = [];
const started = Date.now();
for (const f of files) {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--import", "./test/cf-loader.mjs", join("test", f)], {
    cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  const out = (r.stdout || "") + (r.stderr || "");
  process.stdout.write(`\n== ${f}\n${out}`);
  const m = [...out.matchAll(/(\d+) passed, (\d+) failed/g)].pop();
  if (m) { passed += Number(m[1]); failed += Number(m[2]); }
  if (r.status !== 0 || !m) broken.push(f + (m ? "" : " (no total printed)"));
}

const secs = ((Date.now() - started) / 1000).toFixed(1);
console.log(`\n${files.length} files, ${passed} passed, ${failed} failed (${secs}s)`);
if (broken.length) {
  console.log(`Failed files:\n  ${broken.join("\n  ")}`);
  process.exit(1);
}
