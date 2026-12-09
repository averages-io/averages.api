#!/usr/bin/env node
// The 6-month clock's one-time start (src/inactivity.ts): students who stored something before the clock existed get
// a clock starting today. Run it once, after deploying the API with the INACTIVITY binding.
//
//   CF_API_TOKEN=...  (Account > Workers Scripts > Read is enough)
//   CF_ACCOUNT_ID=...
//   INACTIVITY_ADMIN_KEY=...  (the same value as the Worker secret)
//   node scripts/inactivity-backfill.mjs            a dry run: says what it would do, changes nothing
//   node scripts/inactivity-backfill.mjs --apply    starts the clocks
//
// It only ever starts a clock today, and never touches a student who already has one. Nothing is deleted by this
// script; the first deletions can happen 186 days after the day it's applied.

const TOKEN = process.env.CF_API_TOKEN ?? "";
const ACCOUNT = process.env.CF_ACCOUNT_ID ?? "";
const KEY = process.env.INACTIVITY_ADMIN_KEY ?? "";
const API = process.env.API ?? "https://api.averages.io";
const SCRIPT = process.env.WORKER_NAME ?? "averages-api";
const APPLY = process.argv.includes("--apply");
if (!TOKEN || !ACCOUNT || KEY.length < 32) {
  console.error("Set CF_API_TOKEN, CF_ACCOUNT_ID and INACTIVITY_ADMIN_KEY (32+ characters).");
  process.exit(1);
}

async function cf(path) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${path}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.success === false) throw new Error(`Cloudflare ${path}: ${res.status} ${JSON.stringify(j.errors ?? j).slice(0, 300)}`);
  return j;
}
async function admin(path, body) {
  const res = await fetch(API + path, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(j)}`);
  return j;
}

/** Every object id (with stored data) of one Durable Object class of this Worker. */
async function objectsOf(className) {
  const all = (await cf(`/workers/durable_objects/namespaces?per_page=100`)).result ?? [];
  const ns = all.find((n) => n.class === className && (!n.script || n.script === SCRIPT));
  if (!ns) throw new Error(`no namespace for ${className}`);
  const ids = [];
  let cursor = "";
  do {
    const j = await cf(`/workers/durable_objects/namespaces/${ns.id}/objects?limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    for (const o of j.result ?? []) if (o.hasStoredData !== false) ids.push(o.id);
    cursor = j.result_info?.cursor ?? "";
  } while (cursor);
  return ids;
}

const totals = { students: 0, started: 0, alreadyCounting: 0, failed: 0, unknown: [] };
const uids = new Set();
function add(r) {
  totals.students += r.students ?? 0;
  totals.started += (APPLY ? r.started : r.wouldStart) ?? 0;
  totals.alreadyCounting += r.alreadyCounting ?? 0;
  totals.failed += r.failed ?? 0;
  totals.unknown.push(...(r.unknown ?? []));
  for (const u of r.uids ?? []) uids.add(u);
}

console.log(APPLY ? "Starting clocks (--apply)." : "Dry run: nothing is changed. Run with --apply to start the clocks.");
for (const [source, cls] of [["sync", "SyncStore"], ["calendar", "CalendarStore"]]) {
  const ids = await objectsOf(cls);
  console.log(`${cls}: ${ids.length} stores`);
  for (let i = 0; i < ids.length; i += 100) add(await admin("/admin/inactivity/arm", { source, ids: ids.slice(i, i + 100), apply: APPLY }));
}
for (const source of ["email", "media"]) {
  let cursor = "";
  do {
    const r = await admin("/admin/inactivity/arm", { source, cursor, apply: APPLY });
    add(r);
    cursor = r.cursor ?? "";
  } while (cursor);
  console.log(`${source}: done`);
}

// Canva and Google Drive / OneDrive stores hold no plain student id: check each one belongs to a student found above.
const canva = await objectsOf("CanvaStore").catch(() => []);
const cloud = await objectsOf("CloudStore").catch(() => []);
const um = await admin("/admin/inactivity/unmatched", { uids: [...uids], canva, cloud });

console.log("\nSummary");
console.log(`  students found:            ${uids.size}`);
console.log(`  ${APPLY ? "clocks started:          " : "clocks it would start:   "} ${totals.started} (counted once per place a student was found)`);
console.log(`  already had a clock:       ${totals.alreadyCounting}`);
console.log(`  failed (run it again):     ${totals.failed}`);
console.log(`  stores with no student id: ${totals.unknown.length}${totals.unknown.length ? " (empty or unreadable; not touched)" : ""}`);
console.log(`  Canva stores not matched:  ${um.canva.length}`);
console.log(`  Drive/OneDrive not matched: ${um.cloud.length}`);
if (um.canva.length || um.cloud.length) console.log("  (Those students have no settings record; their stores aren't touched. Send me the ids if you want them looked at.)");
