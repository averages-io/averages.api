// /comments: the class comments under an assignment (everyone in the class sees them), with one level of replies.

import { Hono, type Context, type MiddlewareHandler } from "hono";
import { isDemoSession, type SessionData } from "./session.ts";
import { emojiToNames } from "./emoji.ts";
import { listOf, schoologyGet, SchoologyError } from "./schoology.ts";
import { safeTimeZone } from "./timeZone.ts";
import { cleanDescription, commentText, epochMs, formatWhen, ID_RE, schoologyPostJson } from "./submit.ts";
import { commenters, photoFaculty } from "./submitRoutes.ts";

/** Most comments one assignment shows (the newest). */
export const MAX_CLASS_COMMENTS = 200;
/** Most other people looked up by name and photo for one list. */
const MAX_CLASS_PEOPLE = 20;

/** One class comment for the app. */
export interface ClassComment {
  id: string;
  uid: string;
  /** The student wrote it (the app shows their own name and photo). */
  mine: boolean;
  /** The comment it replies to ("" for a comment of its own). Replies to replies are moved under the first comment. */
  parent: string;
  /** Epoch ms (0 when Schoology didn't say). */
  created: number;
  /** "Oct 6, 2:05 PM" in the student's time zone. */
  when: string;
  /** Plain text, line breaks kept, at most 4000 characters. */
  text: string;
  /** Waiting for the teacher to approve it (only ever the student's own). */
  pending?: true;
}

type Raw = Record<string, any>;

/** One comment, or null when it can't be shown: no usable id or author, deleted, empty, or someone else's awaiting approval. */
export function adaptClassComment(raw: unknown, me: string, tz: string): ClassComment | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Raw;
  const id = String(c.id ?? "");
  const uid = String(c.uid ?? "");
  if (!ID_RE.test(id) || !(ID_RE.test(uid) || uid === me)) return null;
  const status = c.status === undefined || c.status === null ? "1" : String(c.status);
  if (status === "0") return null; // deleted
  const mine = uid === me;
  if (status === "3" && !mine) return null; // awaiting approval: only its writer sees it
  const text = Array.from(commentText(c.comment)).slice(0, 4000).join("");
  if (!text) return null;
  const parent = String(c.parent_id ?? "");
  const created = epochMs(c.created);
  return { id, uid, mine, parent: ID_RE.test(parent) && parent !== "0" && parent !== id ? parent : "", created, when: created ? formatWhen(created, tz) : "", text, ...(status === "3" ? { pending: true as const } : {}) };
}

/**
 * The list for the app, oldest first. Replies point at a comment that is shown: a reply to a reply goes under
 * that reply's own comment, and a reply whose comment is gone becomes a comment of its own.
 */
export function adaptClassComments(payload: unknown, me: string, tz: string): ClassComment[] {
  const all: ClassComment[] = [];
  for (const raw of listOf(payload, "comment")) {
    const c = adaptClassComment(raw, me, tz);
    if (c && !all.some((x) => x.id === c.id)) all.push(c);
  }
  all.sort((a, b) => a.created - b.created || Number(a.id) - Number(b.id));
  const kept = all.slice(-MAX_CLASS_COMMENTS);
  const byId = new Map(kept.map((c) => [c.id, c]));
  const root = (c: ClassComment): string => {
    let at = c, hops = 0;
    while (at.parent && byId.has(at.parent) && hops++ < 20) at = byId.get(at.parent)!;
    return at.id;
  };
  return kept.map((c) => {
    if (!c.parent || !byId.has(c.parent)) return { ...c, parent: "" };
    return { ...c, parent: root(c) === c.id ? "" : root(c) };
  });
}

export async function getClassComments(creds: SessionData, section: string, assignment: string): Promise<any> {
  return schoologyGet(`/sections/${section}/assignments/${assignment}/comments`, creds, { limit: MAX_CLASS_COMMENTS });
}

export async function postClassComment(creds: SessionData, section: string, assignment: string, text: string, parent: string): Promise<any> {
  const { json } = await schoologyPostJson(`/sections/${section}/assignments/${assignment}/comments`, creds, { comment: emojiToNames(text), ...(parent ? { parent_id: parent } : {}) });
  return json;
}

export interface CommentsDeps {
  requireSession: MiddlewareHandler<any>;
  fromOurApp: (c: Context<any>) => Response | null;
}
type C = Context<{ Bindings: Record<string, unknown>; Variables: { session: SessionData } }>;

const MAX_JSON_BYTES = 8 * 1024;

async function readBody(c: C): Promise<Record<string, unknown> | null> {
  if (Number(c.req.header("Content-Length") ?? 0) > MAX_JSON_BYTES) return null;
  try {
    const text = await c.req.text();
    if (text.length > MAX_JSON_BYTES) return null;
    const body = JSON.parse(text);
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

function failure(c: C, error: unknown) {
  if (error instanceof SchoologyError) {
    if (error.status === 403) return c.json({ error: "comments_not_allowed" }, 403);
    return c.json({ error: "schoology_error", status: error.status }, error.status === 404 ? 404 : 502);
  }
  console.error("class_comments_failed", error);
  return c.json({ error: "unexpected_error" }, 500);
}

export function commentsRoutes(deps: CommentsDeps) {
  const app = new Hono<{ Bindings: Record<string, unknown>; Variables: { session: SessionData } }>();
  const begin = (c: C) => {
    c.header("Cache-Control", "private, no-store");
    const session = c.get("session");
    if (isDemoSession(session)) return c.json({ error: "not_available_in_demo" }, 403);
    return null;
  };
  const tz = (c: C) => safeTimeZone(c.req.query("tz"), (c.req.raw as any)?.cf?.timezone);

  /** An assignment's class comments, oldest first, with each other person's name and photo. A 404 is an empty list. */
  app.get("/assignment", deps.requireSession, async (c) => {
    const blocked = begin(c);
    if (blocked) return blocked;
    const section = c.req.query("section") ?? "";
    const id = c.req.query("id") ?? "";
    if (!ID_RE.test(section) || !ID_RE.test(id)) return c.json({ error: "bad_request" }, 400);
    const session = c.get("session");
    let comments: ClassComment[];
    try {
      comments = adaptClassComments(await getClassComments(session, section, id), session.uid, tz(c));
    } catch (error) {
      if (error instanceof SchoologyError && error.status === 404) return c.json({ comments: [], people: {} });
      return failure(c, error);
    }
    const people = await commenters(session, comments.filter((x) => !x.mine).map((x) => x.uid), MAX_CLASS_PEOPLE, await photoFaculty(c, session, section));
    return c.json({ comments, people });
  });

  /** A new class comment, or a reply to one (`parent`), as plain text (1000 characters at most). */
  app.post("/assignment", deps.requireSession, async (c) => {
    const blocked = begin(c) ?? deps.fromOurApp(c);
    if (blocked) return blocked;
    const body = await readBody(c);
    if (!body) return c.json({ error: "invalid_body" }, 400);
    const section = String(body.section ?? "");
    const id = String(body.id ?? "");
    const parent = body.parent === undefined || body.parent === null || body.parent === "" ? "" : String(body.parent);
    if (!ID_RE.test(section) || !ID_RE.test(id) || (parent && !ID_RE.test(parent))) return c.json({ error: "bad_request" }, 400);
    const text = cleanDescription(body.text);
    if (text === null) return c.json({ error: typeof body.text === "string" ? "comment_too_long" : "bad_request" }, 400);
    if (!text) return c.json({ error: "empty_comment" }, 400);
    const session = c.get("session");
    try {
      const answer = await postClassComment(session, section, id, text, parent);
      // Schoology answers with the new comment; when it doesn't, the app's copy stands in until the next load.
      const made = adaptClassComment(answer?.comment && typeof answer.comment === "object" ? answer.comment : answer, session.uid, tz(c));
      return c.json({ ok: true, comment: made && made.mine ? { ...made, parent: made.parent || parent } : null });
    } catch (error) {
      return failure(c, error);
    }
  });

  return app;
}
