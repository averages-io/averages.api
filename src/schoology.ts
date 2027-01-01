/**
 * Thin typed client for the Schoology REST API v1.
 *
 * Every call here is signed server-side (see oauth.ts). Nothing in this file
 * should ever be reachable from the browser without going through a route in
 * index.ts that has already resolved a valid session.
 */

import { noteSchoology, noteReused, noteWait, timing } from "./timing.ts";
import { buildAuthHeader, type Credentials } from "./oauth.ts";
import { isSandboxCreds, sandboxFetch } from "./reviewSandbox.ts";
import { readCmd } from "./shellCmd.ts";

export const SCHOOLOGY_BASE = "https://api.schoology.com/v1";

/** See the comment on the fetch in schoologyGet for why this is 20s. */
export const UPSTREAM_TIMEOUT_MS = 20_000;

export class SchoologyError extends Error {
  // Declared as plain fields rather than TS parameter properties so this file
  // stays runnable under Node's type-stripping (which only removes types and
  // can't emit the assignments parameter properties imply). That's what lets
  // the test suite import this module directly, with no build step.
  status: number;
  body?: string;
  /** On a 429: how long Schoology said to wait (its Retry-After), in ms; null when it didn't say. */
  retryAfterMs: number | null = null;

  constructor(message: string, status: number, body?: string) {
    super(message);
    this.name = "SchoologyError";
    this.status = status;
    this.body = body;
  }
}

/** A Schoology API URL for one of our own paths (ids already checked by the caller), with its query. */
function schoologyUrl(path: string, query: Record<string, string | number | undefined>): URL {
  const url = new URL(`${SCHOOLOGY_BASE}${path.startsWith("/") ? path : `/${path}`}`);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  return url;
}

/**
 * One signed fetch with the upstream timeout. A network failure or timeout
 * becomes a SchoologyError (503/504) so callers keep their one error type, and
 * so the route layer answers 502 rather than a bare 500. The message carries
 * no credential material: `path` is one of our own constants.
 */
async function signedFetch(method: string, url: URL, path: string, creds: Credentials, init: { body?: string; redirect: "follow" | "manual" }): Promise<Response> {
  const started = Date.now();
  try {
    return await signedFetchOnce(method, url, path, creds, init);
  } finally {
    noteSchoology(started, Date.now(), path);
  }
}

async function signedFetchOnce(method: string, url: URL, path: string, creds: Credentials, init: { body?: string; redirect: "follow" | "manual" }): Promise<Response> {
  // The reviewer account (reviewSandbox.ts): answered here, never sent to Schoology.
  if (isSandboxCreds(creds)) return sandboxFetch(method, url.toString(), init.body);
  const auth = await buildAuthHeader(method, url.toString(), creds);
  const headers: Record<string, string> = { Authorization: auth, Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  try {
    return await fetch(url.toString(), {
      method,
      headers,
      body: init.body,
      redirect: init.redirect,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    throw new SchoologyError(
      timedOut
        ? `Schoology did not respond within ${UPSTREAM_TIMEOUT_MS}ms for ${path}`
        : `Could not reach Schoology for ${path}`,
      timedOut ? 504 : 503
    );
  }
}

async function failure(response: Response, path: string): Promise<SchoologyError> {
  const body = await response.text().catch(() => "");
  const err = new SchoologyError(`Schoology returned ${response.status} for ${path}`, response.status, body.slice(0, 500));
  if (response.status === 429) err.retryAfterMs = retryAfterMs(response.headers.get("Retry-After"));
  return err;
}

export const READS = {
  on: typeof navigator !== "undefined" && (navigator as any).userAgent === "Cloudflare-Workers",
  shareMs: 30_000,
  max: 400,
};
const shared = new Map<string, { at: number; text: string; keep: number }>();
const whoOf = (creds: Credentials) => `${creds.key}\u0000${creds.token ?? ""}`;

/** Forget a student's shared reads: after anything that changes their Schoology. */
export function forgetReads(creds: Credentials): void {
  const who = whoOf(creds) + "\u0001";
  for (const k of [...shared.keys()]) if (k.startsWith(who)) shared.delete(k);
}
export function forgetAllReads(): void {
  shared.clear();
  askedFresh.clear();
}

/**
 * `?fresh=1`: the page was opened from a notification, so what it's about is newer than the shared reads. They're
 * forgotten once for the page's requests together (at most every 2 seconds for a student), not for each of them.
 */
const askedFresh = new Map<string, number>();
export function freshReads(creds: Credentials, now = Date.now()): boolean {
  const who = whoOf(creds);
  if (now - (askedFresh.get(who) ?? 0) < 2000) return false;
  if (askedFresh.size >= READS.max) askedFresh.clear();
  askedFresh.set(who, now);
  forgetReads(creds);
  return true;
}

/**
 * One Schoology request as it went, for Ask A.I.'s steps: credentials that carry a `trace` list (a per-request copy
 * of the session) get every GET noted, the 429s Schoology's own retries waited out included. Nothing else is kept.
 */
export interface TraceEntry {
  method: "GET"; path: string; status: number; ms: number; body?: unknown; reused?: boolean; waitedMs?: number;
  /** The command sent to the API for it (Ask A.I.'s gateway), exactly. */
  line?: string;
  /** The API refused it: outside the question's pass. */
  denied?: boolean;
}
/**
 * Ask A.I.'s runner holds no Schoology sign-in: its credentials carry a `gateway` that sends each read to the API as a
 * command (`dir /schoology/…`) with the lookup's token, and `onWait` for when Schoology says to slow down. `noWait` is
 * the API's own side of such a read: a 429 goes straight back, and the runner does the waiting.
 */
export type Gateway = (line: string) => Promise<Response>;
type Traced = Credentials & { trace?: TraceEntry[]; gateway?: Gateway; onWait?: (ms: number) => void; noWait?: boolean; noShare?: boolean };
/** Credentials for one Ask A.I. lookup: no keys or tokens, only the way to ask the API. */
export type GatedCreds = Credentials & { trace: TraceEntry[]; gateway: Gateway; onWait?: (ms: number) => void; seen?: Map<string, Promise<unknown>> };
/**
 * `seen` is the question's own record of reads already made (shared by its lookups, all under one pass): the same
 * Schoology read asked for again (the class list, by every lookup) is answered from it, not sent to Schoology again.
 */
export const gatedCreds = (trace: TraceEntry[], gateway: Gateway, onWait?: (ms: number) => void, seen?: Map<string, Promise<unknown>>): GatedCreds =>
  ({ key: "", secret: "", trace, gateway, onWait, seen } as unknown as GatedCreds);
const pathWithQuery = (path: string, query: Record<string, string | number | undefined>) => {
  const q = Object.entries(query).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${v}`).join("&");
  return `/v1${path}${q ? `?${q}` : ""}`;
};

export async function schoologyGet<T = unknown>(
  path: string,
  creds: Credentials,
  query: Record<string, string | number | undefined> = {}
): Promise<T> {
  const gate = (creds as Traced).gateway;
  if (gate) return gatedGet<T>(path, creds as GatedCreds, query);
  const trace = (creds as Traced).trace;
  if (!trace) return schoologyGetShared<T>(path, creds, query);
  const t0 = Date.now(), entry: TraceEntry = { method: "GET", path: pathWithQuery(path, query), status: 0, ms: 0 };
  trace.push(entry);
  try {
    const v = await schoologyGetShared<T>(path, creds, query, entry);
    entry.status = 200; entry.body = v;
    return v;
  } catch (e) {
    entry.status = e instanceof SchoologyError ? e.status : 0;
    throw e;
  } finally {
    entry.ms = Date.now() - t0;
  }
}

/**
 * A read through the API: the command it shows is the one sent. Schoology's "slow down" (a 429 the API passes back)
 * is waited out here and sent again: at most 3 tries, each its own entry.
 */
async function gatedGet<T>(path: string, creds: GatedCreds, query: Record<string, string | number | undefined>): Promise<T> {
  const pq = pathWithQuery(path, query);
  if (creds.seen) {
    const had = creds.seen.get(pq);
    if (had) return had as Promise<T>;
    const p = gatedSend<T>(path, pq, creds);
    creds.seen.set(pq, p);
    p.catch(() => creds.seen?.delete(pq));
    return p;
  }
  return gatedSend<T>(path, pq, creds);
}
async function gatedSend<T>(path: string, pq: string, creds: GatedCreds): Promise<T> {
  const line = readCmd(pq).slice(2);
  for (let i = 0; ; i++) {
    const entry: TraceEntry = { method: "GET", path: pq, status: 0, ms: 0, line: `$ ${line}` };
    creds.trace.push(entry);
    const t0 = Date.now();
    let res: Response;
    try { res = await creds.gateway(line); } catch { entry.ms = Date.now() - t0; throw new SchoologyError(`Could not reach the API for ${path}`, 503); }
    entry.status = res.status;
    if (res.headers.get("X-Reused") === "1") entry.reused = true;
    if (res.ok) {
      const v = (await res.json()) as T;
      entry.ms = Date.now() - t0; entry.body = v;
      return v;
    }
    const body = await res.text().catch(() => "");
    entry.ms = Date.now() - t0;
    if (res.status === 403 && res.headers.get("X-Access") === "denied") entry.denied = true;
    const err = new SchoologyError(entry.denied ? `Access denied for ${path}` : `Schoology returned ${res.status} for ${path}`, res.status, body.slice(0, 500));
    if (res.status !== 429) throw err;
    err.retryAfterMs = retryAfterMs(res.headers.get("Retry-After"));
    if (i >= 2) throw err;
    const ms = Math.min(RATE_LIMIT_WAITS_MS[i], Math.max(100, err.retryAfterMs ?? RATE_LIMIT_WAITS_MS[i]));
    entry.waitedMs = ms;
    creds.onWait?.(ms);
    await sleep(ms);
  }
}

async function schoologyGetShared<T = unknown>(
  path: string,
  creds: Credentials,
  query: Record<string, string | number | undefined> = {},
  entry?: TraceEntry
): Promise<T> {
  // Ask A.I.'s reads (POST /ai/sh) always go to Schoology and are never kept: what a question read isn't held for later
  if (!READS.on || (creds as Traced).noShare) return schoologyGetFresh<T>(path, creds, query);
  const url = schoologyUrl(path, query);
  const k = `${whoOf(creds)}\u0001${url.href}`;
  const hit = shared.get(k);
  // Kept as text and parsed for each caller, so no request can change another's copy.
  if (hit && Date.now() - hit.at < hit.keep) { noteReused(); if (entry) entry.reused = true; return JSON.parse(hit.text) as T; }
  const value = await schoologyGetFresh<T>(path, creds, query);
  const now = Date.now();
  try { shared.delete(k); shared.set(k, { at: now, text: JSON.stringify(value), keep: READS.shareMs }); } catch { /* not worth keeping */ }
  if (shared.size > READS.max) for (const [key, v] of shared) { if (now - v.at >= v.keep || shared.size > READS.max * 0.8) shared.delete(key); else break; }
  return value;
}

async function schoologyGetFresh<T = unknown>(
  path: string,
  creds: Credentials,
  query: Record<string, string | number | undefined> = {}
): Promise<T> {
  const url = schoologyUrl(path, query);

  const grouped = await inGroup<T>(url, path, creds);
  if (grouped) return grouped.value;
  const response = await signedGet(url, path, creds);

  if (!response.ok) throw await failure(response, path);

  return (await response.json()) as T;
}

/* ── Multi-Get: reads a request makes in the same moment, sent to Schoology as one call ── */

export const GROUP_SIZE = 12;
/** A Multi-Get counts as 3 of Schoology's 50 calls whatever its size, so a smaller group costs more than it saves. */
const GROUP_MIN = 4;
/** Up to this many, a student's assignment and discussion lists go one by one: a group answers a little later. */
const WORK_LISTS_APART = 12;
const WORK_LIST = /^\/sections\/\d+\/(assignments|discussions)$/;
const GROUPABLE = /^\/(sections\/\d+\/(assignments|discussions|enrollments|updates)|users\/\d+)$/;

interface Waiting { url: URL; path: string; answer: (r: { value: any } | null) => void; fail: (error: unknown) => void }
const waiting = new WeakMap<object, Map<string, Waiting[]>>();

/** This read's answer from a Multi-Get, or null when it has to be asked for by itself. */
function inGroup<T>(url: URL, path: string, creds: Credentials): Promise<{ value: T } | null> {
  const request = timing(), { trace, noShare, noWait } = creds as Traced;
  if (!request || trace || noShare || noWait || !GROUPABLE.test(path) || isSandboxCreds(creds)) return Promise.resolve(null);
  const mine = waiting.get(request) ?? new Map<string, Waiting[]>();
  waiting.set(request, mine);
  return new Promise((answer, fail) => {
    const who = whoOf(creds), list = mine.get(who);
    if (list) return void list.push({ url, path, answer, fail });
    const reads: Waiting[] = [{ url, path, answer, fail }];
    mine.set(who, reads);
    setTimeout(() => {
      mine.delete(who);
      const work = reads.filter((r) => WORK_LIST.test(r.path)), apart = work.length <= WORK_LISTS_APART ? work : [];
      for (const r of apart) r.answer(null);
      const rest = reads.filter((r) => !apart.includes(r)), groups = Math.ceil(rest.length / GROUP_SIZE);
      for (let g = 0; g < groups; g++) void sendGroup(rest.filter((_, i) => i % groups === g), creds);
    }, 0);
  });
}

async function sendGroup(reads: Waiting[], creds: Credentials): Promise<void> {
  const apart = (r: Waiting) => r.answer(null);
  if (reads.length < GROUP_MIN) return reads.forEach(apart);
  try {
    const body = JSON.stringify({ request: reads.map((r) => r.url.pathname + r.url.search) });
    const response = await untilAllowed(() => signedFetch("POST", schoologyUrl("/multiget", {}), "/multiget", creds, { body, redirect: "manual" }), creds);
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return reads.forEach(apart);
    }
    const answers: any[] = ((await response.json()) as any)?.response ?? [];
    reads.forEach((r, i) => {
      const a = answers[i], code = Number(a?.response_code);
      if (!a || !String(a.location ?? "").includes(r.url.pathname)) return apart(r);
      if (code === 401 || code === 403) return r.fail(new SchoologyError(`Schoology returned ${code} for ${r.path}`, code));
      if (code !== 200) return apart(r);
      r.answer({ value: typeof a.body === "string" ? JSON.parse(a.body) : a.body });
    });
  } catch {
    reads.forEach(apart);
  }
}

// Schoology's Retry-After always says 10 s, but its 50 calls are back about 3 s after the first of them.
export const RATE_LIMIT_WAITS_MS = [1000, 1000, 1500, 2000, 3000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * How long Schoology's 429 says to wait (its Retry-After header: seconds, or a date), in ms; null when it doesn't say.
 * Schoology gives each student 50 API calls that refill every 5 seconds, so this is never more than about 5 s.
 */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const v = header.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(parseFloat(v) * 1000);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

function signedGet(url: URL, path: string, creds: Credentials): Promise<Response> {
  return untilAllowed(() => signedGetOnce(url, path, creds), creds, path);
}

async function untilAllowed(send: () => Promise<Response>, creds: Credentials, path = ""): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await send();
    const fallback = RATE_LIMIT_WAITS_MS[attempt];
    if (res.status !== 429 || fallback === undefined || (creds as Traced).noWait) return res;
    await res.body?.cancel().catch(() => {});
    const told = retryAfterMs(res.headers.get("Retry-After"));
    const wait = told === null ? fallback : Math.min(fallback, Math.max(100, told));
    // A little jitter, so the calls that were refused together don't all come back together.
    const ms = wait + Math.floor(Math.random() * 250);
    noteWait(ms);
    const trace = (creds as Traced).trace;
    if (trace) { const last = trace.filter((t) => t.path.startsWith(`/v1${path}`)).pop(); if (last) last.waitedMs = (last.waitedMs ?? 0) + ms; }
    await sleep(ms);
  }
}

async function signedGetOnce(url: URL, path: string, creds: Credentials): Promise<Response> {
  let at = url;
  for (let hop = 0; ; hop++) {
    const res = await signedFetch("GET", at, path, creds, { redirect: "manual" });
    if (res.status < 300 || res.status >= 400 || res.status === 304) return res;
    const loc = res.headers.get("Location");
    if (!loc || hop >= 3) return res;
    let next: URL;
    try { next = new URL(loc, at); } catch { return res; }
    if (next.protocol !== "https:" || next.hostname !== new URL(SCHOOLOGY_BASE).hostname) return res;
    await res.body?.cancel().catch(() => {});
    at = next;
  }
}

export async function schoologyRequest<T = unknown>(
  method: "POST" | "PUT" | "DELETE",
  path: string,
  creds: Credentials,
  body?: unknown,
  query: Record<string, string | number | undefined> = {}
): Promise<T | null> {
  // Ask A.I. only reads: its credentials can't change anything
  if ((creds as Traced).gateway) throw new SchoologyError(`Ask A.I. can't change anything in Schoology (${method} ${path})`, 403);
  const url = schoologyUrl(path, query);
  forgetReads(creds);
  const response = await signedFetch(method, url, path, creds, {
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.ok) throw await failure(response, path);
  const text = await response.text().catch(() => "");
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** schoologyRequest("POST", ...). */
export function schoologyPost<T = unknown>(
  path: string,
  creds: Credentials,
  body: unknown,
  query: Record<string, string | number | undefined> = {}
): Promise<T | null> {
  return schoologyRequest<T>("POST", path, creds, body, query);
}

/**
 * Schoology wraps list responses in a singular-noun key
 * (`{"section": [...]}`, `{"assignment": [...]}`), and returns a bare object
 * rather than an array when there's exactly one result. This normalizes both
 * into a plain array so callers never have to special-case either.
 */
export function listOf<T = Record<string, unknown>>(
  payload: unknown,
  key: string
): T[] {
  if (!payload || typeof payload !== "object") return [];
  const value = (payload as Record<string, unknown>)[key];
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") return [value as T];
  return [];
}

export interface SchoologyUser {
  uid?: string | number;
  id?: string | number;
  name_display?: string;
  name_first?: string;
  name_last?: string;
  primary_email?: string;
  picture_url?: string;
  role_id?: string | number;
  /** The school's own ID for this person (often the student number). Not every school fills it in. */
  school_uid?: string | number;
}

export async function getMe(creds: Credentials): Promise<SchoologyUser> {
  return schoologyGet<SchoologyUser>("/users/me", creds);
}

/**
 * A teacher or admin account: its Schoology role is marked faculty (GET /roles/{id}: "faculty": 1). Averages.io is
 * for students, so these can't sign in. Unknown (no role, or Schoology won't say) counts as a student.
 */
export async function isFacultyAccount(me: SchoologyUser, creds: Credentials): Promise<boolean> {
  const role = String(me.role_id ?? "");
  if (!/^\d{1,20}$/.test(role)) return false;
  try {
    const r = await schoologyGet<{ faculty?: number | string }>(`/roles/${role}`, creds);
    return String(r?.faculty ?? "0") === "1";
  } catch {
    return false;
  }
}

export async function getSections(uid: string, creds: Credentials) {
  const payload = await schoologyGet(`/users/${uid}/sections`, creds);
  return listOf(payload, "section");
}

export async function getGrades(uid: string, creds: Credentials) {
  const payload = await schoologyGet(`/users/${uid}/grades`, creds);
  return listOf(payload, "section");
}

export async function getAssignments(sectionId: string, creds: Credentials) {
  return getAssignmentsWithAttachments(sectionId, creds);
}

export async function getMessages(
  folder: "inbox" | "sent",
  creds: Credentials,
  limit?: number
) {
  const payload = await schoologyGet(`/messages/${folder}`, creds, limit ? { limit } : {});
  return listOf(payload, "message");
}

/**
 * One assignment with its attachments (description, files, links). Used by
 * the assignment page and by Edit in Canva, which re-reads the assignment
 * itself rather than trusting a file URL from the browser: the only files it
 * will ever download are ones Schoology lists on that student's assignment.
 */
export async function getAssignment(sectionId: string, assignmentId: string, creds: Credentials) {
  return schoologyGet<Record<string, any>>(`/sections/${sectionId}/assignments/${assignmentId}`, creds, {
    with_attachments: "true",
  });
}

export const COURSE_FILE_PAGE = 200;

/** A section's Materials documents; exactly COURSE_FILE_PAGE back means there may be more. */
export async function getDocuments(sectionId: string, creds: Credentials) {
  const payload = await schoologyGet(`/sections/${sectionId}/documents`, creds, {
    limit: COURSE_FILE_PAGE,
    with_attachments: "true",
  });
  return listOf(payload, "document");
}

export async function getAssignmentsWithAttachments(sectionId: string, creds: Credentials) {
  // Paged (Schoology's assignment docs: start/limit, with a `total`): a class with more than one page of
  // assignments gets the rest too, up to 3 pages (600), each assignment once.
  const out: Record<string, any>[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < 3; page++) {
    const payload: any = await schoologyGet(`/sections/${sectionId}/assignments`, creds, {
      start: page * COURSE_FILE_PAGE,
      limit: COURSE_FILE_PAGE,
      with_attachments: "true",
    });
    const list = listOf<Record<string, any>>(payload, "assignment");
    for (const a of list) {
      const id = String(a?.id ?? "");
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      out.push(a);
    }
    const total = Number(payload?.total);
    if (list.length < COURSE_FILE_PAGE || (Number.isFinite(total) && out.length >= total)) break;
  }
  return out;
}

/**
 * Whether the student has posted in a discussion: its replies (GET /sections/{id}/discussions/{id}/comments,
 * Schoology's discussion-reply docs) include one with their uid. Up to 2 pages of 200. Schoology's own To Do
 * leaves a discussion out of Overdue once the student has posted in it.
 */
export async function postedInDiscussion(sectionId: string, discussionId: string, uid: string, creds: Credentials): Promise<boolean> {
  for (let page = 0; page < 2; page++) {
    const payload: any = await schoologyGet(`/sections/${sectionId}/discussions/${discussionId}/comments`, creds, { start: page * COURSE_FILE_PAGE, limit: COURSE_FILE_PAGE });
    const list = listOf<Record<string, any>>(payload, "comment");
    if (list.some((c) => String(c?.uid ?? "") === String(uid))) return true;
    const total = Number(payload?.total);
    if (list.length < COURSE_FILE_PAGE || (Number.isFinite(total) && (page + 1) * COURSE_FILE_PAGE >= total)) return false;
  }
  return false;
}

export async function getDiscussions(sectionId: string, creds: Credentials) {
  const payload = await schoologyGet(`/sections/${sectionId}/discussions`, creds, { limit: COURSE_FILE_PAGE });
  return listOf(payload, "discussion");
}

/** One discussion, for its page (the prompt, due date and points). */
export async function getDiscussion(sectionId: string, discussionId: string, creds: Credentials) {
  return schoologyGet<Record<string, any>>(`/sections/${sectionId}/discussions/${discussionId}`, creds);
}

/** One document with its attachment, so a download is looked up again on the Worker. */
export async function getDocument(sectionId: string, documentId: string, creds: Credentials) {
  return schoologyGet<Record<string, any>>(`/sections/${sectionId}/documents/${documentId}`, creds, {
    with_attachments: "true",
  });
}

/** True for an https URL on Schoology's API host, the only place a signed request may go. */
export function isSchoologyApiUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname === "api.schoology.com";
  } catch {
    return false;
  }
}

export function isSafeAttachmentTarget(u: URL): boolean {
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password || u.port !== "") return false;
  if (!host.includes(".") || host === "localhost" || host.endsWith(".localhost")) return false;
  if (/^[\d.]+$/.test(host) || host.startsWith("[")) return false; // IPv4 / IPv6 literals
  return true;
}

/**
 * Reads a response body, stopping (and failing) as soon as it passes
 * `maxBytes`. When the size is announced up front, the bytes go straight into
 * one buffer of that size, so a big file isn't held twice in memory.
 */
async function readCapped(res: Response, maxBytes: number): Promise<ArrayBuffer> {
  if (!res.body) return new ArrayBuffer(0);
  const reader = res.body.getReader();
  const declared = Number(res.headers.get("Content-Length") ?? 0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (declared > 0 && declared <= maxBytes) {
    const out = new Uint8Array(declared);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total === declared ? out.buffer : out.slice(0, total).buffer;
      if (total + value.byteLength > declared) {
        // More than announced (a decompressed body, say): carry on the slow way.
        chunks.push(out.slice(0, total));
        chunks.push(value);
        total += value.byteLength;
        break;
      }
      out.set(value, total);
      total += value.byteLength;
    }
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SchoologyError("Attachment is too large", 413);
    }
  }
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new SchoologyError("Attachment is too large", 413);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}

/**
 * Opens an attachment for the signed-in student and returns Schoology's final
 * response (body not read yet), for streaming or reading.
 *
 * `downloadPath` must come from Schoology's own assignment response (never
 * from the browser) and must be on api.schoology.com, the only host our OAuth
 * signature is ever sent to. Schoology answers with a redirect to its file
 * storage; that's followed by hand (https only, at most 3 hops) so the
 * Authorization header is never forwarded to another host.
 */
export async function openAttachment(downloadPath: string, creds: Credentials): Promise<Response> {
  if (!isSchoologyApiUrl(downloadPath)) {
    throw new SchoologyError("Attachment is not on api.schoology.com", 400);
  }
  const get = async (url: string) => {
    if (isSandboxCreds(creds)) return sandboxFetch("GET", url);
    const headers: Record<string, string> = {};
    if (isSchoologyApiUrl(url)) headers.Authorization = await buildAuthHeader("GET", url, creds);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      return await fetch(url, { headers, redirect: "manual", signal: controller.signal });
    } catch {
      const timedOut = controller.signal.aborted;
      throw new SchoologyError(timedOut ? "Attachment download timed out" : "Could not download the attachment", timedOut ? 504 : 503);
    } finally {
      clearTimeout(timer);
    }
  };

  let url = downloadPath;
  let res = await get(url);
  for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400; hop++) {
    const location = res.headers.get("Location");
    if (!location) break;
    const next = new URL(location, url);
    if (!isSafeAttachmentTarget(next)) throw new SchoologyError("Attachment redirect is not allowed", 502);
    url = next.toString();
    res = await get(url);
  }
  if (!res.ok) {
    const err = new SchoologyError(`Schoology returned ${res.status} for an attachment`, res.status);
    // how long Schoology said to wait, for the app's file pictures (GET /data/preview passes it on)
    if (res.status === 429) err.retryAfterMs = retryAfterMs(res.headers.get("Retry-After"));
    throw err;
  }
  return res;
}

/** An attachment's bytes (for Edit in Canva), refused past `maxBytes`. */
export async function downloadAttachment(
  downloadPath: string,
  creds: Credentials,
  maxBytes: number
): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const res = await openAttachment(downloadPath, creds);
  const declared = Number(res.headers.get("Content-Length") ?? 0);
  if (declared > maxBytes) throw new SchoologyError("Attachment is too large", 413);
  const bytes = await readCapped(res, maxBytes);
  const contentType = (res.headers.get("Content-Type") ?? "").split(";")[0].trim();
  return { bytes, contentType };
}
