// The reviewer account's pretend Schoology.
import type { Credentials } from "./oauth.ts";
import { schoologyLocalMs } from "./adapt.ts";
import {
  CLASSMATES,
  FILES,
  SANDBOX_ZONE,
  SCHOOL_EVENTS,
  SECTIONS,
  SEED_THREADS,
  SEEDED_REVISIONS,
  SEEDED_SUBMISSION_COMMENTS,
  SEEDED_CLASS_COMMENTS,
  STUDENT,
  makePdf,
  titrationPng,
  type AssignmentDef,
  type DueSpec,
  type SectionDef,
} from "./reviewSandboxData.ts";

export const SANDBOX_KEY = "averages-review-sandbox";
export const SANDBOX_SECRET = "averages-review-sandbox-secret";
/** Not a Schoology uid (those are digits), so its stored data can never be a real student's. */
export const REVIEW_UID = "r:reviewer";

export function isSandboxCreds(creds: Pick<Credentials, "key" | "secret"> | null | undefined): boolean {
  return !!creds && creds.key === SANDBOX_KEY && creds.secret === SANDBOX_SECRET;
}

const API_HOST = "api.schoology.com";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GRADING_PERIOD = "7010000101";
const SCHOOL_ID = "7010000001";
const SCHOOL_NAME = "Averages Sample High School";
/** Where this sandbox's files download from (an api.schoology.com URL, as isSchoologyApiUrl requires). */
const ATTACHMENT_BASE = `https://${API_HOST}/v1/attachment/sandbox/`;
/** Where its uploads go (isUploadLocation accepts any *.schoology.com https URL). */
const UPLOAD_BASE = `https://${API_HOST}/v1/upload/sandbox/`;
/** Most sent messages, uploads and revisions remembered, each. */
export const MAX_KEPT = 50;
export const MAX_KEPT_FILE_BYTES = 1024 * 1024;
export const MAX_KEPT_BYTES_TOTAL = 8 * 1024 * 1024;

type Raw = Record<string, any>;

/* ── What the reviewer did (per isolate) ───────────────────────────────── */

interface MessageRow {
  thread: string;
  subject: string;
  author: string;
  recipients: string;
  at: number;
  text: string;
  unread: boolean;
}

const state = {
  /** Messages and replies the reviewer sent, oldest first. */
  sent: [] as MessageRow[],
  /** Threads opened from the inbox (Schoology marks them read). */
  read: new Set<string>(),
  /** Threads the reviewer marked unread again (PUT /messages/inbox/{id}). */
  unread: new Set<string>(),
  /** Files announced with POST /upload, by Schoology file id (with their bytes once sent, within the caps above). */
  uploads: new Map<string, { filename: string; filesize: number; md5: string; uploaded: boolean; at: number; bytes?: Uint8Array }>(),
  /** Comments the reviewer added to their own turn-ins (a file turn-in's description), oldest first. */
  comments: [] as { section: string; assignment: string; id: number; comment: string; created: number }[],
  /** Class comments the reviewer added under assignments, oldest first. */
  classComments: [] as { section: string; assignment: string; id: number; comment: string; parent: string; created: number }[],
  /** Turned-in revisions, oldest first. */
  revisions: [] as { section: string; assignment: string; raw: Raw }[],
  /** Events the reviewer put on their own calendar (an imported school calendar), oldest first. */
  events: [] as Raw[],
  nextEvent: 7990000100,
  nextThread: 7800000100,
  nextFile: 7900000100,
  nextRevision: 7950000100,
  nextComment: 7960000100,
};

/** The comments added to the reviewer's turn-ins (tests). */
export function sandboxComments(): readonly { section: string; assignment: string; comment: string }[] {
  return state.comments;
}

/** Back to a fresh account (tests). */
export function resetSandbox(): void {
  state.sent = [];
  state.read.clear();
  state.uploads.clear();
  state.revisions = [];
  state.events = [];
  state.comments = [];
  state.classComments = [];
}

function keep<T>(list: T[], item: T): void {
  list.push(item);
  while (list.length > MAX_KEPT) list.shift();
}

/* ── Time ──────────────────────────────────────────────────────────────── */

let zoneDate: Intl.DateTimeFormat | null = null;

/** "YYYY-MM-DD HH:MM:SS" in SANDBOX_ZONE for a day relative to today there, the way Schoology writes due dates. */
function wall(spec: DueSpec, now: number): string {
  zoneDate ??= new Intl.DateTimeFormat("en-US", { timeZone: SANDBOX_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
  const p: Record<string, number> = {};
  for (const part of zoneDate.formatToParts(new Date(now))) if (part.type !== "literal") p[part.type] = Number(part.value);
  const [days, hour, minute] = spec;
  return new Date(Date.UTC(p.year, p.month - 1, p.day + days, hour, minute, 0)).toISOString().slice(0, 19).replace("T", " ");
}

/** Unix seconds, as a string (Schoology's timestamps). */
const unix = (ms: number) => String(Math.floor(ms / 1000));

/* ── Responses ─────────────────────────────────────────────────────────── */

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function notFound(): Response {
  return json(404, { error: "Not found" });
}

/** A request body as text (signedFetch sends a JSON string; an upload's PUT sends bytes). */
function bodyBytes(body: unknown): number {
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (typeof body === "string") return new TextEncoder().encode(body).byteLength;
  return 0;
}

function bodyJson(body: unknown): Raw | null {
  if (typeof body !== "string") return null;
  try {
    const v = JSON.parse(body);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/* ── Classes, assignments and grades ───────────────────────────────────── */

const sectionById = (id: string) => SECTIONS.find((s) => s.id === id) ?? null;
const assignmentIn = (s: SectionDef, id: string) => s.assignments.find((a) => a.id === id) ?? null;
const teacherName = (s: SectionDef) => `${s.teacher.title} ${s.teacher.last}`;

function sectionJson(s: SectionDef): Raw {
  return {
    id: s.id,
    course_title: s.title,
    course_code: s.code,
    course_id: s.courseId,
    school_id: SCHOOL_ID,
    section_title: `Period ${s.period}`,
    section_code: `P${s.period}`,
    section_school_code: `${s.code}-${s.period}`,
    active: 1,
    description: "",
    grading_periods: [GRADING_PERIOD],
    admin: 0,
  };
}

const fileBytes = new Map<string, Uint8Array>();
function bytesOf(fileId: string): Uint8Array | null {
  const def = FILES[fileId];
  if (!def) return null;
  let bytes = fileBytes.get(fileId);
  if (!bytes) {
    bytes = def.kind === "png" ? titrationPng() : makePdf(def.heading ?? def.title, def.lines ?? []);
    fileBytes.set(fileId, bytes);
  }
  return bytes;
}

const MIME: Record<string, string> = { pdf: "application/pdf", png: "image/png" };

function fileJson(fileId: string, now: number): Raw {
  const def = FILES[fileId];
  return {
    id: fileId,
    type: "file",
    title: def.title,
    filename: def.filename,
    filesize: bytesOf(fileId)!.byteLength,
    extension: def.kind,
    filemime: MIME[def.kind],
    timestamp: unix(now - def.daysAgo * DAY),
    download_path: `${ATTACHMENT_BASE}${fileId}`,
  };
}

function categoryId(s: SectionDef, a: AssignmentDef): string {
  return s.categories[a.category]?.id ?? "0";
}

function assignmentJson(s: SectionDef, a: AssignmentDef, now: number, withAttachments: boolean): Raw {
  const out: Raw = {
    id: a.id,
    title: a.title,
    description: a.description,
    due: a.due ? wall(a.due, now) : "",
    grading_scale: "0",
    grading_period: GRADING_PERIOD,
    grading_category: categoryId(s, a),
    max_points: String(a.maxPoints),
    factor: "1",
    is_final: "0",
    show_comments: "1",
    allow_dropbox: a.dropbox ? "1" : "0",
    allow_discussion: "1", // Schoology's default: the class comments box is on
    published: "1",
    type: a.type,
    grade_item_id: a.id,
    available: "1",
    completed: a.graded ? "1" : "0",
    dropbox_locked: a.locked ? "1" : "0",
    folder_id: a.folder ?? "0",
    assignment_type: "basic",
    count_in_grade: "1",
  };
  if (withAttachments && (a.files?.length || a.links?.length)) {
    out.attachments = {};
    if (a.files?.length) out.attachments.files = { file: a.files.map((f) => fileJson(f, now)) };
    if (a.links?.length) out.attachments.links = { link: a.links.map((l, i) => ({ id: `${a.id}${i}`, type: "link", title: l.title, url: l.url })) };
  }
  return out;
}

function documentJson(s: SectionDef, d: SectionDef["documents"][number], now: number, withAttachments: boolean): Raw {
  const out: Raw = { id: d.id, title: d.title, course_fid: d.folder ?? "0", available: 1, published: 1, section_id: s.id };
  if (withAttachments) out.attachments = { files: { file: [fileJson(d.file, now)] } };
  return out;
}

/** The class grade as Schoology reports it: weighted by category when it has weights, else total points. */
function finalPct(s: SectionDef): number {
  const graded = s.assignments.filter((a) => a.graded);
  const weighted = s.categories.filter((c) => c.weight > 0);
  if (!weighted.length) {
    const earned = graded.reduce((n, a) => n + a.graded!.earned, 0);
    const possible = graded.reduce((n, a) => n + a.maxPoints, 0);
    return possible ? Math.round((earned / possible) * 10000) / 100 : 0;
  }
  let sum = 0;
  let weights = 0;
  weighted.forEach((c) => {
    const inCat = graded.filter((a) => s.categories[a.category]?.id === c.id);
    const possible = inCat.reduce((n, a) => n + a.maxPoints, 0);
    if (!possible) return;
    sum += c.weight * (inCat.reduce((n, a) => n + a.graded!.earned, 0) / possible);
    weights += c.weight;
  });
  return weights ? Math.round((sum / weights) * 10000) / 100 : 0;
}

function gradesEntry(s: SectionDef, now: number): Raw {
  const graded = s.assignments.filter((a) => a.graded);
  const rows = graded.map((a) => ({
    enrollment_id: `${s.id.slice(-2)}${a.id.slice(-4)}`,
    assignment_id: a.id,
    grade: a.graded!.earned,
    exception: 0,
    max_points: a.maxPoints,
    is_final: 0,
    timestamp: unix(now - a.graded!.daysAgo * DAY),
    comment: "",
    override: null,
    pending: null,
    type: "assignment",
    category_id: categoryId(s, a),
  }));
  const newest = Math.min(...graded.map((a) => a.graded!.daysAgo));
  return {
    section_id: s.id,
    period: [{ period_id: GRADING_PERIOD, period_title: "Semester 1", assignment: rows }],
    final_grade: [{ period_id: GRADING_PERIOD, grade: finalPct(s), comment: "" }],
    grading_category: s.categories.map((c, i) => ({ id: c.id, title: c.title, weight: c.weight, delta: i })),
    timestamp: Number.isFinite(newest) ? unix(now - newest * DAY) : undefined,
  };
}

function teacherEnrollment(s: SectionDef): Raw {
  const t = s.teacher;
  return {
    id: `${t.uid.slice(-3)}${s.id.slice(-3)}`,
    uid: t.uid,
    name_title: t.title,
    name_first: t.first,
    name_last: t.last,
    name_display: teacherName(s),
    admin: 1,
    status: 1,
    picture_url: "",
  };
}

/** Events in [start, end] (YYYY-MM-DD, inclusive), both optional. */
function inRange(start: string, url: URL): boolean {
  const day = start.slice(0, 10);
  const from = url.searchParams.get("start_date");
  const to = url.searchParams.get("end_date");
  return (!from || day >= from) && (!to || day <= to);
}

function sectionEvents(s: SectionDef, now: number): Raw[] {
  const out: Raw[] = [];
  for (const a of s.assignments) {
    if (!a.due) continue;
    // Schoology lists an assignment on the calendar under the assignment's own id.
    out.push({ id: a.id, title: a.title, description: "", start: wall(a.due, now), has_end: 0, all_day: 0, type: a.type, assignment_id: a.id, max_points: a.maxPoints, realm: "section", section_id: s.id });
  }
  for (const e of s.events) {
    out.push({ id: e.id, title: e.title, description: e.description, start: wall(e.start, now), has_end: 0, all_day: e.allDay ? 1 : 0, type: "event", realm: "section", section_id: s.id });
  }
  return out;
}

/** A class's folder: its subfolders, documents and assignments (folder "0" is the top level). */
function folderJson(s: SectionDef, folderId: string): Raw | null {
  const folder = s.folders.find((f) => f.id === folderId);
  if (folderId !== "0" && !folder) return null;
  const here = (id: string | undefined) => (id ?? "0") === folderId;
  const items: Raw[] = [
    ...s.folders.filter((f) => f.parent === folderId).map((f) => ({ id: f.id, title: f.title, type: "folder", color: f.color, published: 1 })),
    ...s.documents.filter((d) => here(d.folder)).map((d) => ({ id: d.id, title: d.title, type: "document", published: 1 })),
    // Graded discussions are listed as assignments, the kind the app's Materials page files them under.
    ...s.assignments.filter((a) => here(a.folder)).map((a) => ({ id: a.id, title: a.title, type: a.type === "assessment" ? "assessment" : "assignment", published: 1 })),
  ];
  return { id: folderId, title: folder?.title ?? s.title, "folder-item": items };
}

/* ── Messages ──────────────────────────────────────────────────────────── */

const TEACHERS = SECTIONS.map((s) => ({ uid: s.teacher.uid, name: teacherName(s) }));

function allRows(now: number): MessageRow[] {
  const rows: MessageRow[] = [];
  for (const t of SEED_THREADS) {
    for (const r of t.rows) {
      const mine = r.author === "me";
      rows.push({
        thread: t.id,
        subject: t.subject,
        author: mine ? REVIEW_UID : r.author,
        recipients: mine ? t.teacher : REVIEW_UID,
        at: now - r.hoursAgo * HOUR,
        text: r.text,
        unread: !!r.unread,
      });
    }
  }
  return rows.concat(state.sent);
}

function threadsOf(now: number): Map<string, MessageRow[]> {
  const threads = new Map<string, MessageRow[]>();
  for (const row of allRows(now)) {
    const list = threads.get(row.thread) ?? [];
    list.push(row);
    threads.set(row.thread, list);
  }
  for (const list of threads.values()) list.sort((a, b) => a.at - b.at);
  return threads;
}

const isMine = (r: MessageRow) => r.author === REVIEW_UID;
const threadUnread = (id: string, rows: MessageRow[]) => state.unread.has(id) || (!state.read.has(id) && rows.some((r) => !isMine(r) && r.unread));

/** PUT /messages/inbox/{id} { message_status: "read" | "unread" }: answers nothing, like Schoology. */
function putStatus(id: string, body: unknown, now: number): Response {
  const rows = threadsOf(now).get(id);
  if (!rows || !rows.some((r) => !isMine(r))) return notFound();
  const status = bodyJson(body)?.message_status;
  if (status !== "read" && status !== "unread") return json(400, { error: "message_status must be read or unread" });
  if (status === "unread") {
    state.read.delete(id);
    state.unread.add(id);
    if (state.unread.size > MAX_KEPT * 2) state.unread.delete(state.unread.values().next().value!);
  } else {
    state.unread.delete(id);
    state.read.add(id);
    if (state.read.size > MAX_KEPT * 2) state.read.delete(state.read.values().next().value!);
  }
  return new Response(null, { status: 204 });
}

function rowJson(r: MessageRow, unread: boolean): Raw {
  return {
    id: r.thread,
    subject: r.subject,
    recipient_ids: r.recipients,
    last_updated: unix(r.at),
    author_id: r.author,
    message_status: unread ? "unread" : "read",
    message: r.text,
  };
}

/** The inbox or sent list: one entry per thread, newest first. */
function messageList(folder: "inbox" | "sent", now: number, limit: number): Raw[] {
  const out: Raw[] = [];
  for (const [id, rows] of threadsOf(now)) {
    const latest = rows[rows.length - 1];
    if (folder === "inbox") {
      const theirs = rows.filter((r) => !isMine(r));
      if (!theirs.length) continue;
      out.push({ ...rowJson(latest, threadUnread(id, rows)), author_id: theirs[theirs.length - 1].author, subject: rows[0].subject });
    } else {
      const mine = rows.filter(isMine);
      if (!mine.length) continue;
      out.push({ ...rowJson(mine[mine.length - 1], false), subject: rows[0].subject });
    }
  }
  out.sort((a, b) => Number(b.last_updated) - Number(a.last_updated));
  return out.slice(0, limit);
}

/** Recipient ids from a send: digits, each one a teacher of the student's. */
function recipientsOf(value: unknown): string[] | null {
  const ids = String(value ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!ids.length || !ids.every((id) => TEACHERS.some((t) => t.uid === id))) return null;
  return ids;
}

function sendMessage(path: string[], body: Raw | null, now: number): Response {
  if (!body || typeof body.message !== "string" || !body.message.trim()) return json(400, { error: "Message is required" });
  const recipients = recipientsOf(body.recipient_ids);
  if (!recipients) return json(403, { error: "Recipient not allowed" });
  let thread: string;
  let subject = String(body.subject ?? "").slice(0, 200);
  if (path.length === 1) {
    if (!subject.trim()) return json(400, { error: "Subject is required" });
    thread = String(state.nextThread++);
  } else {
    thread = path[1];
    const rows = threadsOf(now).get(thread);
    if (!rows) return notFound();
    subject ||= rows[0].subject;
  }
  const row: MessageRow = { thread, subject, author: REVIEW_UID, recipients: recipients.join(","), at: now, text: body.message.slice(0, 20_000), unread: false };
  keep(state.sent, row);
  return json(201, rowJson(row, false));
}

/* ── Turning in work ───────────────────────────────────────────────────── */

const EXT_MIME: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", txt: "text/plain" };
const extOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? "";

function revisionFile(id: string, filename: string, filesize: number, at: number): Raw {
  const ext = extOf(filename);
  return { id, type: "file", title: filename, filename, filesize, extension: ext, filemime: EXT_MIME[ext] ?? "application/octet-stream", timestamp: unix(at), download_path: `${ATTACHMENT_BASE}${id}` };
}

/** The sample work turned in before the review: a generated PDF named for it, made once. */
const seededBytes = new Map<string, Uint8Array>();
function seededFileBytes(fileId: string): Uint8Array | null {
  const seeded = SEEDED_REVISIONS.find((r) => r.file?.id === fileId);
  if (!seeded?.file) return null;
  let bytes = seededBytes.get(fileId);
  if (!bytes) {
    bytes = makePdf(seeded.file.filename.replace(/\.pdf$/i, ""), ["Sample work turned in on the reviewer account.", "", `${STUDENT.name_display}`]);
    seededBytes.set(fileId, bytes);
  }
  return bytes;
}

/**
 * A turned-in file's download: its own bytes when they were kept, else a
 * one-page PDF that says the sample account didn't keep it. Null for an id
 * no turn-in has.
 */
function turnedInDownload(fileId: string): Response | null {
  const seeded = seededFileBytes(fileId);
  if (seeded) return new Response(seeded.slice(), { status: 200, headers: { "Content-Type": "application/pdf", "Content-Length": String(seeded.byteLength) } });
  let file: Raw | undefined;
  for (const r of state.revisions) file ??= rawFiles(r.raw).find((f) => f.id === fileId);
  if (!file) return null;
  const upload = state.uploads.get(fileId);
  if (upload?.bytes) {
    const type = EXT_MIME[extOf(upload.filename)] ?? "application/octet-stream";
    return new Response(upload.bytes.slice(), { status: 200, headers: { "Content-Type": type, "Content-Length": String(upload.bytes.byteLength) } });
  }
  const stand = makePdf(String(file.filename ?? "File"), ["The sample account keeps turned-in files up to 1 MB (8 MB in all).", "This one wasn't kept, so here is a stand-in."]);
  return new Response(stand, { status: 200, headers: { "Content-Type": "application/pdf", "Content-Length": String(stand.byteLength) } });
}

function rawFiles(raw: Raw): Raw[] {
  const list = raw?.attachments?.files?.file;
  return Array.isArray(list) ? list : [];
}

/** Keeps an upload's bytes within MAX_KEPT_FILE_BYTES / MAX_KEPT_BYTES_TOTAL, dropping the oldest kept first. */
function keepBytes(fileId: string, body: unknown): void {
  const upload = state.uploads.get(fileId);
  if (!upload) return;
  const view = body instanceof ArrayBuffer ? new Uint8Array(body) : ArrayBuffer.isView(body) ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength) : typeof body === "string" ? new TextEncoder().encode(body) : null;
  if (!view || view.byteLength > MAX_KEPT_FILE_BYTES) return;
  upload.bytes = view.slice();
  let total = 0;
  for (const u of state.uploads.values()) total += u.bytes?.byteLength ?? 0;
  for (const [id, u] of state.uploads) {
    if (total <= MAX_KEPT_BYTES_TOTAL) break;
    if (!u.bytes || id === fileId) continue;
    total -= u.bytes.byteLength;
    delete u.bytes;
  }
}

function seededRevisions(section: string, assignment: string, now: number): Raw[] {
  return SEEDED_REVISIONS.filter((r) => r.section === section && r.assignment === assignment).map((r) => {
    const at = now - r.daysAgo * DAY;
    const raw: Raw = { revision_id: r.revisionId, uid: REVIEW_UID, created: unix(at), late: 0, draft: 0, num_items: r.file ? 1 : 0 };
    if (r.body) raw.body = r.body;
    if (r.file) raw.attachments = { files: { file: [revisionFile(r.file.id, r.file.filename, seededFileBytes(r.file.id)?.byteLength ?? r.file.filesize, at)] } };
    return raw;
  });
}

function startUpload(body: Raw | null, now: number): Response {
  const filename = body?.filename;
  const filesize = body?.filesize;
  if (typeof filename !== "string" || !filename.trim() || typeof filesize !== "number" || !Number.isInteger(filesize) || filesize < 1) {
    return json(400, { error: "filename and filesize are required" });
  }
  const id = String(state.nextFile++);
  state.uploads.set(id, { filename: filename.slice(0, 255), filesize, md5: String(body?.md5_checksum ?? ""), uploaded: false, at: now });
  while (state.uploads.size > MAX_KEPT) state.uploads.delete(state.uploads.keys().next().value!);
  return json(200, { id, upload_location: `${UPLOAD_BASE}${id}` });
}

function putUpload(fileId: string, body: unknown): Response {
  const upload = state.uploads.get(fileId);
  if (!upload) return notFound();
  // Schoology checks the bytes against what POST /upload announced.
  if (bodyBytes(body) !== upload.filesize) return json(400, { error: "File size does not match" });
  upload.uploaded = true;
  keepBytes(fileId, body);
  return json(200, { id: fileId, filename: upload.filename, filesize: upload.filesize, md5_checksum: upload.md5 });
}

function submit(s: SectionDef, a: AssignmentDef, kind: string, body: Raw | null, now: number): Response {
  if (!a.dropbox) return json(403, { error: "This assignment does not accept submissions" });
  if (a.locked) return json(403, { error: "This assignment is locked" });
  const dueMs = a.due ? schoologyLocalMs(wall(a.due, now), SANDBOX_ZONE) : null;
  const raw: Raw = { revision_id: String(state.nextRevision++), uid: REVIEW_UID, created: unix(now), late: dueMs !== null && dueMs < now ? 1 : 0, draft: 0 };
  if (kind === "file") {
    const ids = body?.["file-attachment"]?.id;
    const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x ?? ""));
    if (!list.length || !list.every((id) => state.uploads.get(id)?.uploaded)) return json(400, { error: "Unknown file" });
    raw.num_items = list.length;
    raw.attachments = { files: { file: list.map((id) => { const u = state.uploads.get(id)!; return revisionFile(id, u.filename, u.filesize, now); }) } };
  } else {
    if (typeof body?.body !== "string" || !body.body.trim()) return json(400, { error: "Body is required" });
    raw.body = body.body.slice(0, 200_000);
    raw.num_items = 1;
  }
  keep(state.revisions, { section: s.id, assignment: a.id, raw });
  return json(201, raw);
}

function history(s: SectionDef, a: AssignmentDef, now: number): Response {
  const mine = state.revisions.filter((r) => r.section === s.id && r.assignment === a.id).map((r) => r.raw);
  return json(200, { revision: [...seededRevisions(s.id, a.id, now), ...mine] });
}

/** The comments on the reviewer's turn-in: the teacher's seeded ones, then whatever the reviewer added. */
function submissionComments(s: SectionDef, a: AssignmentDef, now: number): Response {
  const seeded = SEEDED_SUBMISSION_COMMENTS.filter((c) => c.section === s.id && c.assignment === a.id)
    .map((c) => ({ id: c.id, uid: s.teacher.uid, comment: c.text, created: unix(now - c.daysAgo * DAY), status: "1" }));
  const mine = state.comments.filter((c) => c.section === s.id && c.assignment === a.id)
    .map((c) => ({ id: String(c.id), uid: REVIEW_UID, comment: c.comment, created: String(c.created), status: "1" }));
  const all = [...seeded, ...mine];
  return json(200, { comment: all, total: all.length });
}

/** The class comments under an assignment: the seeded ones (classmates and the teacher), then the reviewer's. */
function classComments(s: SectionDef, a: AssignmentDef, now: number): Response {
  const who = (w: string) => (w === "teacher" ? s.teacher.uid : CLASSMATES.find((m) => m.first === w)?.uid ?? s.teacher.uid);
  const seeded = SEEDED_CLASS_COMMENTS.filter((c) => c.section === s.id && c.assignment === a.id)
    .map((c) => ({ id: c.id, uid: who(c.who), comment: c.text, parent_id: c.parent ?? "0", created: unix(now - c.hoursAgo * HOUR), status: "1" }));
  const mine = state.classComments.filter((c) => c.section === s.id && c.assignment === a.id)
    .map((c) => ({ id: String(c.id), uid: REVIEW_UID, comment: c.comment, parent_id: c.parent || "0", created: String(c.created), status: "1" }));
  const all = [...seeded, ...mine];
  return json(200, { comment: all, total: all.length });
}

/* ── The router ────────────────────────────────────────────────────────── */

const truthy = (v: string | null) => v !== null && v !== "" && v !== "0" && v !== "false";

function me(): Raw {
  return {
    uid: REVIEW_UID,
    id: REVIEW_UID,
    school_id: SCHOOL_ID,
    name_title: "",
    name_first: STUDENT.name_first,
    name_middle: "",
    name_last: STUDENT.name_last,
    name_display: STUDENT.name_display,
    primary_email: STUDENT.primary_email,
    picture_url: "",
    grad_year: STUDENT.grad_year,
    school_uid: STUDENT.school_uid,
    tz_name: SANDBOX_ZONE,
  };
}

function get(path: string[], url: URL, now: number): Response {
  const [realm, id, sub, subId, extra] = path;
  const withAttachments = truthy(url.searchParams.get("with_attachments"));

  // Schoology's search (Add contacts): the sandbox's teachers, classmates and a librarian, by name
  if (realm === "search" && path.length === 1) {
    if (url.searchParams.get("type") !== "user") return json(200, { users: { search_result: [], total: 0 } });
    const q = (url.searchParams.get("keywords") ?? "").toLowerCase().trim();
    const everyone = [
      ...TEACHERS.map((t) => ({ uid: t.uid, name: t.name })),
      ...CLASSMATES.map((m) => ({ uid: m.uid, name: `${m.first} ${m.last}` })),
      { uid: "8300000001", name: "Ms. Alvarez (Librarian)" },
      { uid: "8300000002", name: "Mr. Chen (Counselor)" },
    ];
    // Schoology's search covers every school; one person from somewhere else, who the app should leave out
    const elsewhere = [{ uid: "8300000009", name: "Ms. Chen (Other School)", school: "Somewhere Else High", school_id: "7010000999" }];
    const hits = q ? everyone.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 20) : [];
    const far = q ? elsewhere.filter((p) => p.name.toLowerCase().includes(q)) : [];
    return json(200, { users: { search_result: [...hits.map((p) => ({ ...p, picture_url: "", school: SCHOOL_NAME, school_id: SCHOOL_ID })), ...far.map((p) => ({ ...p, picture_url: "" }))], total: hits.length + far.length } });
  }

  if (realm === "schools" && path.length === 2) return id === String(SCHOOL_ID) ? json(200, { id: SCHOOL_ID, title: SCHOOL_NAME }) : notFound();

  if (realm === "users") {
    // Teachers, classmates and the two staff from search answer as themselves, with Schoology's send_message
    // (1: this student may message them; classmates 0, as with student-to-student messaging off). Any other uid
    // answers as the reviewer.
    if (path.length === 2) {
      const t = TEACHERS.find((x) => x.uid === id), m = CLASSMATES.find((x) => x.uid === id);
      const staff = id === "8300000001" ? "Ms. Alvarez (Librarian)" : id === "8300000002" ? "Mr. Chen (Counselor)" : "";
      // teachers and staff show their school email (as Schoology shows a teacher's to a student); classmates' is empty
      const mail = (n: string) => n.replace(/\(.*\)/g, "").replace(/^(dr|mr|mrs|ms|sra|coach)\.?\s+/i, "").trim().toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "") + "@sample.example.org";
      if (t || staff) return json(200, { uid: id, id: Number(id) || id, school_id: SCHOOL_ID, name_display: t ? t.name : staff, primary_email: mail(t ? t.name : staff), send_message: 1,
        position: t === TEACHERS[0] ? "Science Department Chair, Track Coach" : id === "8300000001" ? "Librarian" : "",
        ...(url.searchParams.get("extended") && t === TEACHERS[0] ? { profile_info: { position: "Science Department Chair, Track Coach", department: "0", subjects_taught: "AP Chemistry, Chemistry", grades_taught: "10, 11, 12", bio: "I've taught here since 2012. Tutoring is at lunch on Tuesdays and Thursdays in Room 214.", interests: "Trail running, baking", activities: "Track and field", phone: "(555) 010-0142", website: "https://sample.example.org/park", address: "1 Sample Street", birthday_date: "1984-04-02 00:00:00", birthday: "April 2" } } : {}) });
      if (m) return json(200, { uid: id, id: Number(id) || id, school_id: SCHOOL_ID, name_display: `${m.first} ${m.last}`, primary_email: "", send_message: 0, ...(url.searchParams.get("extended") ? { profile_info: { bio: "", phone: "555-0100", birthday_date: "2010-01-01 00:00:00", interests: "Chess", activities: "" } } : {}) });
      return json(200, me());
    }
    if (path.length !== 3) return notFound();
    if (sub === "sections") return json(200, { section: SECTIONS.map(sectionJson), total: SECTIONS.length });
    if (sub === "grades") {
      const only = url.searchParams.get("section_id");
      const list = SECTIONS.filter((s) => !only || s.id === only).map((s) => gradesEntry(s, now));
      return json(200, { section: list });
    }
    if (sub === "events") {
      const events = [
        ...SCHOOL_EVENTS.map((e) => ({ id: e.id, title: e.title, description: e.description, start: wall(e.start, now), has_end: 0, all_day: e.allDay ? 1 : 0, type: "event", realm: "school", school_id: SCHOOL_ID })),
        ...state.events,
        ...SECTIONS.flatMap((s) => sectionEvents(s, now)),
      ].filter((e) => inRange(e.start, url));
      return json(200, { event: events, total: events.length });
    }
    return notFound();
  }

  if (realm === "sections") {
    const s = sectionById(id ?? "");
    if (!s) return notFound();
    if (sub === "assignments" && path.length === 3) {
      return json(200, { assignment: s.assignments.map((a) => assignmentJson(s, a, now, withAttachments)), total: s.assignments.length });
    }
    if (sub === "assignments" && path.length === 5 && extra === "comments") {
      const a = assignmentIn(s, subId);
      return a ? classComments(s, a, now) : notFound();
    }
    if (sub === "assignments" && path.length === 4) {
      const a = assignmentIn(s, subId);
      return a ? json(200, assignmentJson(s, a, now, withAttachments)) : notFound();
    }
    if (sub === "documents" && path.length === 3) {
      return json(200, { document: s.documents.map((d) => documentJson(s, d, now, withAttachments)), total: s.documents.length });
    }
    if (sub === "documents" && path.length === 4) {
      const d = s.documents.find((x) => x.id === subId);
      return d ? json(200, documentJson(s, d, now, withAttachments)) : notFound();
    }
    if (path.length === 3) {
      // type=member: the invented classmates (CLASSMATES); anything else: the teacher.
      if (sub === "enrollments") {
        if (url.searchParams.get("type") === "member") {
          const index = SECTIONS.indexOf(s);
          const members = CLASSMATES.filter((m) => m.sections.includes(index)).map((m) => ({ id: `${m.uid.slice(-3)}${s.id.slice(-3)}`, uid: m.uid, name_first: m.first, name_last: m.last, name_display: `${m.first} ${m.last}`, admin: 0, status: 1, picture_url: "" }));
          return json(200, { enrollment: members, total: members.length });
        }
        return json(200, { enrollment: [teacherEnrollment(s)], total: 1 });
      }
      if (sub === "updates") {
        const updates = [...s.updates]
          .sort((a, b) => a.hoursAgo - b.hoursAgo)
          .map((u) => ({ id: u.id, body: u.body, uid: s.teacher.uid, created: unix(now - u.hoursAgo * HOUR), last_updated: unix(now - u.hoursAgo * HOUR), likes: 0, realm: "section", section_id: s.id, num_comments: 0 }));
        return json(200, { update: updates, total: updates.length });
      }
      if (sub === "events") {
        const events = sectionEvents(s, now).filter((e) => inRange(e.start, url));
        return json(200, { event: events, total: events.length });
      }
      if (sub === "grading_categories") {
        return json(200, { grading_category: s.categories.map((c, i) => ({ id: c.id, title: c.title, weight: c.weight, delta: i, calculation_type: 2 })) });
      }
    }
    if (sub === "submissions" && path.length === 5 && extra) {
      const a = assignmentIn(s, subId);
      return a ? history(s, a, now) : notFound();
    }
    if (sub === "submissions" && path.length === 6 && path[4] === REVIEW_UID && path[5] === "comments") {
      const a = assignmentIn(s, subId);
      return a ? submissionComments(s, a, now) : notFound();
    }
    return notFound();
  }

  if (realm === "courses" && sub === "folder" && path.length === 4) {
    // In content URLs the `courses` realm is the section (see extras.ts getFolder).
    const s = sectionById(id ?? "");
    const folder = s ? folderJson(s, subId) : null;
    return folder ? json(200, folder) : notFound();
  }

  if (realm === "messages") {
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit")) || 20));
    if (path.length === 2 && id === "recipients") {
      return json(200, { recipients: TEACHERS.map((t) => ({ id: t.uid, name: t.name, school: SCHOOL_NAME, picture_url: "" })) });
    }
    if (path.length === 2 && (id === "inbox" || id === "sent")) return json(200, { message: messageList(id, now, limit) });
    if (path.length === 3 && (id === "inbox" || id === "sent")) {
      const rows = threadsOf(now).get(sub);
      const here = rows?.some((r) => (id === "sent" ? isMine(r) : !isMine(r)));
      if (!rows || !here) return notFound();
      const unread = threadUnread(sub, rows);
      // Opening a thread from the inbox marks it read, as it does on Schoology.
      if (id === "inbox" && url.searchParams.get("keep_unread") !== "TRUE") {
        state.unread.delete(sub);
        state.read.add(sub);
        if (state.read.size > MAX_KEPT * 2) state.read.delete(state.read.values().next().value!);
      }
      return json(200, { message: rows.map((r) => rowJson(r, unread && !isMine(r))) });
    }
    return notFound();
  }

  if (realm === "attachment" && id === "sandbox" && path.length === 3) {
    const bytes = bytesOf(sub);
    if (!bytes) return turnedInDownload(sub) ?? notFound();
    return new Response(bytes.slice(), {
      status: 200,
      headers: { "Content-Type": MIME[FILES[sub].kind], "Content-Length": String(bytes.byteLength) },
    });
  }

  return notFound();
}

function post(path: string[], body: unknown, now: number): Response {
  const parsed = bodyJson(body);
  if (path[0] === "users" && path[1] === REVIEW_UID && path[2] === "events" && path.length === 3) {
    if (!parsed || typeof parsed.title !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(parsed.start))) return json(400, { error: "Title and start required" });
    const event = { ...parsed, id: String(state.nextEvent++), realm: "user", user_id: REVIEW_UID };
    state.events.push(event);
    if (state.events.length > 200) state.events.shift();
    return json(201, event);
  }
  if (path[0] === "messages" && (path.length === 1 || (path.length === 2 && /^\d+$/.test(path[1])))) return sendMessage(path, parsed, now);
  if (path[0] === "upload" && path.length === 1) return startUpload(parsed, now);
  if (path[0] === "sections" && path[1] === "accesscode" && path.length === 2) {
    const code = String((parsed as any)?.access_code ?? "").toUpperCase();
    if (code === "SAMPLE-JOIN") return json(200, { id: "54179017", uid: REVIEW_UID, section_id: SECTIONS[0].id, admin: 0, status: "1" });
    if (code === "SAMPLE-CLOSED") return json(403, { error: "This course isn't accepting new members." });
    return json(404, { error: "Access code not found." });
  }
  if (path[0] === "sections" && path[2] === "submissions" && path.length === 5 && (path[4] === "file" || path[4] === "create")) {
    const s = sectionById(path[1]);
    const a = s ? assignmentIn(s, path[3]) : null;
    if (!s || !a) return notFound();
    return submit(s, a, path[4], parsed, now);
  }
  if (path[0] === "sections" && path[2] === "assignments" && path.length === 5 && path[4] === "comments") {
    const s = sectionById(path[1]);
    const a = s ? assignmentIn(s, path[3]) : null;
    if (!s || !a) return notFound();
    const text = parsed && typeof parsed.comment === "string" ? parsed.comment.trim() : "";
    if (!text || text.length > 4000) return json(400, { error: "Comment required" });
    const parent = parsed && /^\d+$/.test(String(parsed.parent_id ?? "")) ? String(parsed.parent_id) : "";
    const row = { section: String(path[1]), assignment: String(path[3]), id: state.nextComment++, comment: text, parent, created: Math.floor(now / 1000) };
    keep(state.classComments, row);
    return json(201, { id: String(row.id), uid: REVIEW_UID, comment: row.comment, parent_id: parent || "0", created: unix(now), status: "1" });
  }
  if (path[0] === "sections" && path[2] === "submissions" && path.length === 6 && path[5] === "comments") {
    const s = sectionById(path[1]);
    const a = s ? assignmentIn(s, path[3]) : null;
    if (!s || !a || path[4] !== REVIEW_UID) return notFound();
    const text = parsed && typeof parsed.comment === "string" ? parsed.comment.trim() : "";
    if (!text || text.length > 4000) return json(400, { error: "Comment required" });
    const row = { section: String(path[1]), assignment: String(path[3]), id: state.nextComment++, comment: text, created: Math.floor(now / 1000) };
    keep(state.comments, row);
    return json(201, { id: String(row.id), uid: REVIEW_UID, comment: row.comment, created: unix(now) });
  }
  return notFound();
}

/**
 * Schoology's answer for one request from the reviewer account.
 * `url` is the full URL the real call would go to (api.schoology.com/v1/...,
 * an attachment URL, or an upload location this sandbox handed out).
 */
export async function sandboxFetch(method: string, url: string, body?: unknown): Promise<Response> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return notFound();
  }
  if (u.protocol !== "https:" || u.hostname !== API_HOST || !u.pathname.startsWith("/v1/")) return notFound();
  let path: string[];
  try {
    path = u.pathname.slice(4).split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return notFound();
  }
  const now = Date.now();
  try {
    switch (method.toUpperCase()) {
      case "GET":
        return get(path, u, now);
      case "POST":
        return post(path, body, now);
      case "PUT":
        if (path[0] === "upload" && path[1] === "sandbox" && path.length === 3) return putUpload(path[2], body);
        if (path[0] === "messages" && path[1] === "inbox" && path.length === 3) return putStatus(path[2], body, now);
        return notFound();
      case "DELETE": {
        const at = path[0] === "users" && path[1] === REVIEW_UID && path[2] === "events" && path.length === 4 ? state.events.findIndex((e) => e.id === path[3]) : -1;
        if (at < 0) return path[2] === "events" ? notFound() : json(405, { error: "Method not allowed" });
        state.events.splice(at, 1);
        return new Response(null, { status: 204 });
      }
      default:
        return json(405, { error: "Method not allowed" });
    }
  } catch (error) {
    // Never a thrown error: the callers expect a Response, like fetch gives them.
    console.error("review_sandbox_failed", error instanceof Error ? error.message : String(error));
    return json(500, { error: "Sandbox error" });
  }
}
