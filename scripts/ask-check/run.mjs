// Ask A.I.'s real-model checks: starts worker.js with `wrangler dev` (Cloudflare login needed; uses a little Workers AI),
// asks each question in questions.json as a made-up student, and checks the answer.
//   node scripts/ask-check/run.mjs            every question
//   node scripts/ask-check/run.mjs gpa math   only questions containing one of those words
// Each entry: q (the question); status (the HTTP status expected, 200 if left out); ran (lookups that must run, "a|b" for either); has / not (regexes, case-insensitive, the answer must / must not match).
// The models aren't fully predictable, so a single failure is worth a second run before treating it as a bug.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 8799, GAP_MS = 7000; // Ask A.I. allows 10 questions a minute
const ALL = ["courses", "grades", "assignments", "calendar", "files", "materials", "gpa", "turnins", "contacts", "updates", "drafts"];
const only = process.argv.slice(2).map((w) => w.toLowerCase());
const QS = JSON.parse(fs.readFileSync(path.join(HERE, "questions.json"), "utf8")).filter((x) => !only.length || only.some((w) => x.q.toLowerCase().includes(w)));

const dev = spawn("npx", ["wrangler", "dev", "-c", path.join(HERE, "wrangler.jsonc"), "--port", String(PORT)], { cwd: path.resolve(HERE, "../.."), stdio: ["ignore", "pipe", "pipe"] });
let log = "";
const ready = new Promise((ok, no) => {
  const on = (d) => { log += d; if (/Ready on/.test(log)) ok(); };
  dev.stdout.on("data", on); dev.stderr.on("data", on);
  dev.on("exit", (c) => no(new Error(`wrangler dev stopped (${c}):\n${log.slice(-2000)}`)));
  setTimeout(() => no(new Error(`wrangler dev didn't start in 90 s:\n${log.slice(-2000)}`)), 90_000);
});
const stop = () => { try { dev.kill("SIGINT"); } catch {} };
process.on("SIGINT", () => { stop(); process.exit(130); });

let failed = 0;
try {
  await ready;
  for (const [i, x] of QS.entries()) {
    if (i) await new Promise((r) => setTimeout(r, GAP_MS));
    const r = await fetch(`http://localhost:${PORT}/`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: x.q, perms: x.perms ?? ALL, history: x.history ?? [], messages: true }) }).then((r) => r.json());
    const b = r.body ?? {}, answer = (b.parts ?? []).map((p) => p.text).join("\n");
    // the lookups that ran, from the last step's list of outputs ("what_it_takes target=… granted · 3 reads")
    const ran = new Set((b.steps ?? []).flatMap((s) => s.out ?? []).filter((l) => / granted\b/.test(l)).map((l) => l.trim().split(/\s/)[0]));
    const bad = [];
    if (r.status !== (x.status ?? 200) || (b.error && b.error !== x.error)) bad.push(`HTTP ${r.status} ${b.error ?? ""}`);
    for (const t of x.ran ?? []) if (!t.split("|").some((n) => ran.has(n))) bad.push(`didn't run ${t}`);
    for (const re of x.has ?? []) if (!new RegExp(re, "i").test(answer)) bad.push(`missing /${re}/`);
    for (const re of x.not ?? []) if (new RegExp(re, "im").test(answer)) bad.push(`has /${re}/`);
    if (bad.length) failed++;
    console.log(`${bad.length ? "FAIL" : "ok  "} ${x.q}  (${Math.round((r.ms ?? 0) / 1000)} s)`);
    if (bad.length) console.log(bad.map((m) => `     - ${m}`).join("\n") + `\n     ran: ${[...ran].join(", ") || "nothing"}\n     answer: ${answer.replace(/\n/g, " / ").slice(0, 400)}`);
  }
  console.log(`\n${QS.length - failed} of ${QS.length} passed`);
} catch (e) { console.error(e.message); failed = failed || 1; }
stop();
process.exit(failed ? 1 : 0);
