#!/usr/bin/env node
// Ask A.I. live test: whole conversations against the real model on Cloudflare (Workers AI, the same Granite the app
// uses), through the API running on this computer (`npx wrangler dev`), signed in as the reviewer account, whose
// Schoology is the made-up one in src/reviewSandbox.ts. No real student's data is read. Each question costs a few of
// the account's Workers AI neurons (10,000 a day are free).
//
//   1. .dev.vars has SESSION_SECRET, REVIEW_KEY, REVIEW_SECRET (16+ characters each) and ASK_TEST_UNLIMITED=1
//   2. npx wrangler dev            (in another terminal; signed in with `npx wrangler login`)
//   3. node scripts/ask-live.mjs   [--chats scripts/ask-live-chats.json] [--only "title words"] [--out ask-live-report.md]
//
// Writes a report (every question, what was looked up, the answer, and whether it passed its checks) and prints a
// summary. Nothing is stored anywhere else.

import { readFileSync, writeFileSync } from "node:fs";

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const API = (process.env.API ?? "http://localhost:8787").replace(/\/$/, "");
const ORIGIN = process.env.APP_ORIGIN ?? "http://localhost:3000";
const KEY = process.env.REVIEW_KEY ?? "";
const SECRET = process.env.REVIEW_SECRET ?? "";
const CHATS = arg("--chats", new URL("./ask-live-chats.json", import.meta.url).pathname);
const OUT = arg("--out", "ask-live-report.md");
const ONLY = (arg("--only", "") ?? "").toLowerCase();
// /ai/ask allows 10 questions a minute per student
const GAP_MS = Number(process.env.GAP_MS ?? 6500);
const PERMS = ["courses", "grades", "assignments", "calendar", "files", "materials", "gpa", "turnins", "contacts", "updates", "drafts"];

if (KEY.length < 16 || SECRET.length < 16) {
  console.error("Set REVIEW_KEY and REVIEW_SECRET (the same values as in .dev.vars), e.g. export REVIEW_KEY=...");
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function signIn() {
  const res = await fetch(API + "/auth/session", { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify({ key: KEY, secret: SECRET }) });
  const cookie = (res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie") ?? ""]).map((c) => c.split(";")[0]).filter(Boolean).join("; ");
  if (!res.ok || !cookie) throw new Error(`sign-in failed: ${res.status} ${await res.text()}`);
  return cookie;
}

/** One question, as the app asks it: the last 4 turns of this chat go with it. */
async function ask(cookie, question, history, lang = "en") {
  const t0 = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(API + "/ai/ask", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Cookie: cookie, Origin: ORIGIN }, body: JSON.stringify({ question, lang, perms: PERMS, useMessages: true, history: history.slice(-4) }) });
    const data = await res.json().catch(() => ({}));
    if (res.status === 429) { await sleep(20000); continue; }
    return { status: res.status, data, ms: Date.now() - t0 };
  }
  return { status: 429, data: { error: "rate_limited" }, ms: Date.now() - t0 };
}

/** What the answer says, the way the app keeps it for the next question (each part on its own line). */
const answerText = (data) => (Array.isArray(data?.parts) ? data.parts.map((p) => p.text).join("\n") : data?.error ? `(error: ${data.error})` : "(no answer)").slice(0, 1900);
/** The lookups that ran ("find_assignments class=…"), from the steps: what our code ran instead of the model's pick, when it did. */
function toolsRun(data) {
  const out = [];
  for (const st of data?.steps ?? []) {
    const lines = [st.run ?? "", ...(st.out ?? [])].join("\n").split("\n");
    const instead = lines.find((l) => l.startsWith("our code runs instead"));
    const picked = instead ? instead.replace(/^[^:]*:\s*/, "").split(/;\s*/) : lines.filter((l) => /^tool_call: /.test(l)).map((l) => l.replace(/^tool_call: /, ""));
    for (const p of picked) { const t = p.replace(/^use\s+/, "").trim(); if (/^[a-z_]+/.test(t)) out.push(t.slice(0, 160)); }
  }
  return [...new Set(out)];
}
const followUpRead = (data) => (data?.steps ?? []).find((s) => s.title === "Read the follow-up")?.out?.[0] ?? "";

/** Checks one turn against what the chat file expects. */
function judge(t, res, text, tools) {
  const fails = [];
  const e = t.expect ?? {};
  if (res.status !== 200) fails.push(`status ${res.status}`);
  if (e.tool && !tools.some((x) => x.startsWith(e.tool))) fails.push(`expected the lookup ${e.tool}, ran ${tools.join(", ") || "none"}`);
  if (e.noTool && tools.length) fails.push(`expected no lookup, ran ${tools.join(", ")}`);
  for (const w of [].concat(e.contains ?? [])) if (!text.toLowerCase().includes(String(w).toLowerCase())) fails.push(`answer should mention "${w}"`);
  for (const w of [].concat(e.notContains ?? [])) if (text.toLowerCase().includes(String(w).toLowerCase())) fails.push(`answer should not say "${w}"`);
  if (e.maxChars && text.length > e.maxChars) fails.push(`answer is ${text.length} characters (over ${e.maxChars})`);
  return fails;
}

const chats = JSON.parse(readFileSync(CHATS, "utf8")).filter((c) => !ONLY || c.title.toLowerCase().includes(ONLY));
const cookie = await signIn();
console.log(`Signed in as the reviewer. ${chats.length} chats, ${chats.reduce((n, c) => n + c.turns.length, 0)} questions.\n`);
const lines = [`# Ask A.I. live test`, ``, `${new Date().toISOString()} · ${API} · the reviewer account (made-up Schoology data)`, ``];
let pass = 0, fail = 0, neurons = 0;
const failures = [];
for (const chat of chats) {
  console.log(chat.title);
  lines.push(`## ${chat.title}`, ``);
  const history = [];
  for (const t of chat.turns) {
    const res = await ask(cookie, t.say, history, t.lang ?? "en");
    const text = answerText(res.data);
    const tools = toolsRun(res.data);
    const fails = t.expect ? judge(t, res, text, tools) : [];
    neurons += Number(res.data?.neurons?.question) || 0;
    if (fails.length) { fail++; failures.push(`${chat.title} › "${t.say}": ${fails.join("; ")}`); } else if (t.expect) pass++;
    const mark = !t.expect ? "·" : fails.length ? "FAIL" : "ok";
    console.log(`  ${mark.padEnd(4)} ${t.say}  →  ${text.split("\n")[0].slice(0, 90)}`);
    lines.push(`**Student:** ${t.say}`, ``);
    const fu = followUpRead(res.data);
    if (fu) lines.push(`- Read as: ${fu}`);
    lines.push(`- Looked up: ${tools.length ? tools.map((x) => "`" + x + "`").join(", ") : "nothing"}`, `- ${res.ms} ms · ${res.data?.neurons?.question ?? "?"} neurons`);
    if (t.expect) lines.push(`- Check: ${fails.length ? "**FAIL** " + fails.join("; ") : "ok"}`);
    lines.push(``, `**Ask A.I.:**`, ``, ...text.split("\n").slice(0, 25).map((l) => `> ${l}`), ``);
    history.push({ q: t.say, a: text });
    await sleep(GAP_MS);
  }
}
lines.splice(4, 0, `**${pass} passed, ${fail} failed** · ${Math.round(neurons * 100) / 100} neurons used`, ``, ...(failures.length ? ["### Failures", "", ...failures.map((f) => `- ${f}`), ""] : []));
writeFileSync(OUT, lines.join("\n"));
console.log(`\n${pass} passed, ${fail} failed · ${Math.round(neurons * 100) / 100} neurons · report: ${OUT}`);
if (fail) process.exitCode = 1;
