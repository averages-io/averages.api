// Ask A.I.'s pass: what the agent runner holds instead of the student's Schoology sign-in. POST /ai/sh grants one per
// question, for only the boxes the student ticked, for 3 minutes. Each lookup then asks for its own token with the
// pass (`use find_assignments …`), and each read is sent with that token (`dir /schoology/…`). The API checks both and
// answers 403 Access denied for anything outside the pass; only the API ever holds the sign-in (sealed inside them).

import { PERMS, type Perm } from "./ask.ts";
import { TOOL_PERM } from "./askTools.ts";
import { openValue, sealValue } from "./session.ts";
import type { KVLike } from "./sync.ts";

export type Box = Perm | "messages";
export const BOX_NAMES: readonly Box[] = [...PERMS, "messages"];
/** How long a pass (and each lookup's token) lasts, in seconds: one question. */
export const PASS_TTL = 180;
const PASS_PURPOSE = "ai-pass-v1", TOOL_PURPOSE = "ai-tool-v1";

export interface Pass { uid: string; boxes: Box[]; session: unknown; id: string }
export interface ToolToken { uid: string; boxes: Box[]; session: unknown; passId: string; tool: string; row: number }

const boxList = (v: unknown): v is Box[] => Array.isArray(v) && v.every((b) => BOX_NAMES.includes(b));
export const makePass = (p: Pass, secret: string, ttl = PASS_TTL) => sealValue(p, secret, PASS_PURPOSE, ttl);
export async function openPass(token: string, secret: string): Promise<Pass | null> {
  const v = await openValue(token, secret, PASS_PURPOSE) as Pass | null;
  return v && typeof v.uid === "string" && typeof v.id === "string" && boxList(v.boxes) && v.session ? v : null;
}
export const makeToolToken = (t: ToolToken, secret: string, ttl = PASS_TTL) => sealValue(t, secret, TOOL_PURPOSE, ttl);
export async function openToolToken(token: string, secret: string): Promise<ToolToken | null> {
  const v = await openValue(token, secret, TOOL_PURPOSE) as ToolToken | null;
  return v && typeof v.uid === "string" && typeof v.passId === "string" && typeof v.tool === "string" && boxList(v.boxes) && v.session ? v : null;
}

/** The general read (classes, grades and assignments) when no lookup fits: granted with "courses" or "assignments". */
export const OVERVIEW_TOOL = "read_overview";
/** Whether a pass may run a lookup, and the boxes that are off when it may not. Null: no such lookup. */
export function mayUse(tool: string, boxes: readonly Box[]): { ok: boolean; off: Box[] } | null {
  if (tool === OVERVIEW_TOOL) return boxes.includes("courses") || boxes.includes("assignments") ? { ok: true, off: [] } : { ok: false, off: ["courses"] };
  const need = (TOOL_PERM as Record<string, Box[]>)[tool];
  if (!need) return null;
  const off = need.filter((b) => !boxes.includes(b));
  return { ok: !off.length, off };
}

const COURSE_READS: Box[] = ["courses", "assignments", "grades", "gpa", "files", "materials", "turnins", "contacts", "updates", "calendar"];
/** Each Schoology path a lookup reads, and the boxes that may read it (any one of them). `U` is the student's own id. */
const SCOPE: [RegExp, Box[]][] = [
  [/^\/users\/U\/sections$/, COURSE_READS],
  [/^\/users\/U\/grades$/, ["grades", "gpa"]],
  [/^\/users\/U\/events$/, ["calendar"]],
  [/^\/sections\/\d+\/assignments(\/\d+)?$/, ["assignments", "grades", "turnins", "files"]],
  [/^\/sections\/\d+\/documents(\/\d+)?$/, ["files", "materials"]],
  [/^\/courses\/\d+\/folder\/\d+$/, ["materials", "files"]],
  [/^\/sections\/\d+\/grading_categories$/, ["grades"]],
  // a grading period's name and dates (which term a grade is for): part of reading grades, and of the GPA
  [/^\/gradingperiods\/\d+$/, ["grades", "gpa"]],
  [/^\/sections\/\d+\/discussions(\/\d+(\/comments)?)?$/, ["assignments"]],
  [/^\/sections\/\d+\/enrollments$/, ["contacts"]],
  [/^\/sections\/\d+\/updates$/, ["updates"]],
  [/^\/sections\/\d+\/events$/, ["calendar"]],
  [/^\/sections\/\d+\/submissions\/\d+\/U$/, ["turnins"]],
  [/^\/messages\/(inbox|sent)(\/\d+)?$/, ["messages"]],
  [/^\/users\/\d+$/, ["contacts", "messages"]],
];
/** The boxes that may read a Schoology path (any of them), or null when no lookup ever reads it. */
export function boxesFor(path: string, uid: string): Box[] | null {
  if (!/^\d+$/.test(uid)) return null;
  for (const [re, boxes] of SCOPE) if (new RegExp(re.source.replace(/U/g, uid)).test(path)) return boxes;
  return null;
}
export const mayRead = (path: string, uid: string, boxes: readonly Box[]) => (boxesFor(path, uid) ?? []).some((b) => boxes.includes(b));

// ---------- what the student allowed, kept by the API ----------

/**
 * The student's Ask A.I. choice from Settings > A.I. Models (on, and the boxes ticked), kept on our server beside their
 * synced settings (its own key, so it's kept whether or not Sync Across Devices is on). `grant` reads it here: a pass is
 * only ever for these boxes, whatever a request says.
 */
export interface AskChoice { on: boolean; boxes: Box[]; at: string }
const choiceKey = (uid: string) => `ask:${uid}`;
export const cleanBoxes = (v: unknown): Box[] => (Array.isArray(v) ? BOX_NAMES.filter((b) => v.includes(b)) : []);
export async function loadAskChoice(kv: KVLike, uid: string): Promise<AskChoice | null> {
  const raw = await kv.get(choiceKey(uid), "json") as Partial<AskChoice> | null;
  if (!raw || typeof raw !== "object" || typeof raw.on !== "boolean") return null;
  return { on: raw.on, boxes: raw.on ? cleanBoxes(raw.boxes) : [], at: typeof raw.at === "string" ? raw.at : "" };
}
export async function saveAskChoice(kv: KVLike, uid: string, on: boolean, boxes: unknown): Promise<AskChoice> {
  const choice: AskChoice = { on, boxes: on ? cleanBoxes(boxes) : [], at: new Date().toISOString() };
  await kv.put(choiceKey(uid), JSON.stringify(choice));
  return choice;
}
export const deleteAskChoice = (kv: KVLike, uid: string) => kv.delete(choiceKey(uid));
/** The boxes a pass may have: the ones the student turned on, or none. */
export const allowedBoxes = (choice: AskChoice | null): Box[] => (choice?.on ? choice.boxes : []);

// ---------- `ls /ai/outputs`: the lookups run under a pass ----------

type Got = { cmd: string; data: unknown };
type Row = { line: string; ok: boolean; reads: number; answered?: boolean; got: Got[] };
/**
 * The most data one pass keeps for `ls /ai/outputs`, in characters of JSON: past it, a read is counted but not kept.
 * It's held in this Worker copy's memory (128 MB in all, shared by every request it serves), so it stays small, and
 * OUTPUTS_ALL_MAX caps every pass together: when many questions run at once, the replies stop being kept (each
 * lookup's line still is) rather than the Worker running out of memory and failing every request on it.
 */
export const OUTPUTS_MAX = 200_000;
export const OUTPUTS_ALL_MAX = 8_000_000;
let keptAll = 0;
const LOG = new Map<string, { exp: number; rows: Row[]; sent: number; size: number; school?: unknown[] }>();
/** The school calendar dates the app sent with the question, kept for this pass only (`dir /calendar/school`). */
export const keepSchoolDates = (passId: string, dates: unknown[]) => { logOf(passId).school = dates; };
export const schoolDatesOf = (passId: string): unknown[] | null => LOG.get(passId)?.school ?? null;
/** The most commands one pass can send: about four times what one question needs (45 Schoology reads, a few lookups). */
export const SH_PER_PASS = 200;
/** Counts a command sent with a pass (or one of its tokens); false once it's over SH_PER_PASS. */
export const countCommand = (passId: string) => ++logOf(passId).sent <= SH_PER_PASS;
const logOf = (passId: string) => {
  const now = Date.now();
  for (const [k, v] of LOG) if (v.exp < now) { keptAll = Math.max(0, keptAll - v.size); LOG.delete(k); }
  let l = LOG.get(passId);
  if (!l) { l = { exp: now + PASS_TTL * 1000, rows: [], sent: 0, size: 0 }; LOG.set(passId, l); }
  return l;
};
/** Notes a lookup asked for under a pass; its row number goes in the lookup's token. */
export function noteUse(passId: string, line: string, ok: boolean, answered = false, data?: unknown): number {
  const l = logOf(passId);
  if (l.rows.length >= 40) return -1;
  const i = l.rows.push({ line: line.replace(/^use /, ""), ok, reads: 0, answered, got: [] }) - 1;
  if (answered && data !== undefined) keep(l, l.rows[i], line, data);
  return i;
}
/** Notes a read made with a lookup's token, and keeps what it got (for `ls /ai/outputs`) until the pass ends. */
export function noteRead(passId: string, row: number, cmd?: string, data?: unknown): void {
  const l = LOG.get(passId), r = l?.rows[row];
  if (!l || !r) return;
  r.reads++;
  if (cmd !== undefined) keep(l, r, cmd, data);
}
const keep = (l: { size: number }, r: Row, cmd: string, data: unknown) => {
  const n = JSON.stringify(data ?? null).length;
  if (l.size + n > OUTPUTS_MAX || keptAll + n > OUTPUTS_ALL_MAX) return;
  l.size += n;
  keptAll += n;
  r.got.push({ cmd, data });
};
/** Each lookup run under a pass, and what it got: Schoology's replies as they came (or the API's own answer). */
export function outputData(passId: string): { lookup: string; status: string; got: Got[] }[] {
  return (LOG.get(passId)?.rows ?? []).map((r) => ({ lookup: r.line, status: !r.ok ? "403 Access denied" : r.answered ? "answered" : "granted", got: r.got }));
}
/** One line per lookup: `find_assignments class="Spanish 2A"  granted · 3 reads`, `get_gpa  403 Access denied`. */
/** For tests: how much every pass keeps together, in characters. */
export const keptTotal = () => keptAll;
export function outputRows(passId: string): string[] {
  return (LOG.get(passId)?.rows ?? []).map((r) => `${r.line}  ${!r.ok ? "403 Access denied" : r.answered ? "answered" : `granted · ${r.reads} ${r.reads === 1 ? "read" : "reads"}`}`);
}
