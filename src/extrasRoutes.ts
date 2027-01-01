// Routes for the per-page extras and Schoology messages, mounted by index.ts.

import { answerUnlessSame } from "./fingerprint.ts";
import { Hono } from "hono";
import { schoologyZone } from "./sourceZone.ts";
import { facultyPhotosOn } from "./photos.ts";
import {
  addOwnEvents,
  parseOwnEvents,
  removeOwnEvents,
  MAX_ADDED_EVENTS,
  fetchSchoologyClassmates,
  fetchSchoologyEvents,
  fetchSchoologyFolders,
  fetchSchoologyGradebook,
  fetchSchoologyPeople,
  fetchSchoologyUpdates,
  parseRange,
  refused,
  SCHOOLOGY_ID_RE,
} from "./extras.ts";
import { canMessage, searchPeople, whoAre, setThreadStatus,
  adaptRecipients,
  adaptThread,
  deleteThread,
  getRecipients,
  getThread,
  ID_RE,
  loadConversations,
  MAX_RECIPIENTS,
  parseNewMessage,
  parseReply,
  sendNewMessage,
  sendReply,
} from "./messages.ts";
import { SchoologyError } from "./schoology.ts";
import { schoologyPostJson } from "./submit.ts";
import { isDemoSession, type SessionData } from "./session.ts";

export interface ExtrasDeps {
  /** index.ts's requireSession: 401s without a valid session, else sets c.get("session"). */
  requireSession: (c: any, next: () => Promise<void>) => Promise<Response | void>;
  /** index.ts's notFromOurApp: a Response for a foreign Origin or a non-JSON POST, else null. */
  fromOurApp: (c: any) => Response | null;
  /** The student's time zone (the app's ?tz=, else Cloudflare's guess, else UTC). */
  studentTimeZone: (c: any) => string;
  /** Classmates' own photos (the ones they show to classmates), added to a classmates answer. */
  classmatePhotos?: (c: any, answer: any) => Promise<void>;
}

function schoologyFailure(c: any, error: unknown) {
  if (error instanceof SchoologyError) return c.json({ error: "schoology_error", status: error.status }, 502);
  console.error("extras_failed", error instanceof Error ? error.message : String(error));
  return c.json({ error: "unexpected_error" }, 500);
}

/** Read a JSON request body; null when it isn't a JSON object. */
async function jsonBody(c: any): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
}

export function dataExtrasRoutes(deps: ExtrasDeps) {
  const app = new Hono<{ Variables: { session: SessionData } }>();

  // Shared by every extra: no caching anywhere, and no demo. Added to each
  // route rather than with app.use("*"): mounted at /data, a "*" middleware
  // here would also wrap index.ts's own /data routes (the bundle answers a
  // demo session with sample-data mode, not 403).
  const guard = async (c: any, next: () => Promise<void>) => {
    c.header("Cache-Control", "private, no-store");
    if (isDemoSession(c.get("session"))) return c.json({ error: "not_available_in_demo" }, 403);
    await next();
  };

  app.get("/people", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    try {
      const photos = await facultyPhotosOn(c.env, session.uid, c.req.url);
      return c.json(await fetchSchoologyPeople(session.uid, session, { photos }));
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  app.get("/classmates", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    try {
      const answer = await fetchSchoologyClassmates(session.uid, session);
      if (deps.classmatePhotos) await deps.classmatePhotos(c, answer);
      return c.json(answer);
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  app.post("/join", deps.requireSession, guard, async (c: any) => {
    const foreign = deps.fromOurApp(c);
    if (foreign) return foreign;
    const session = c.get("session");
    const body = (await jsonBody(c)) as { code?: unknown } | null;
    const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
    if (!/^[A-Z0-9][A-Z0-9-]{3,19}$/.test(code)) return c.json({ error: "bad_code" }, 400);
    try {
      const { status, json } = await schoologyPostJson("/sections/accesscode", session, { access_code: code });
      if (status >= 200 && status < 300) {
        const section = String(json?.section_id ?? json?.realm_id ?? json?.id ?? "");
        return c.json({ ok: true, section: SCHOOLOGY_ID_RE.test(section) ? section : "" });
      }
      return c.json({ error: "not_joined", status }, 400);
    } catch (error) {
      // Schoology said no (a wrong code, a class that's closed to joining, or this call not being open to students).
      if (error instanceof SchoologyError && error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 429) return c.json({ error: "not_joined", status: error.status }, 400);
      return schoologyFailure(c, error);
    }
  });

  app.get("/updates", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    try {
      return answerUnlessSame(c, await fetchSchoologyUpdates(session.uid, session));
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  app.get("/events", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const range = parseRange(c.req.query("start"), c.req.query("end"));
    if (!range) return c.json({ error: "bad_range" }, 400);
    const course = c.req.query("course");
    if (course !== undefined && !SCHOOLOGY_ID_RE.test(course)) return c.json({ error: "bad_request" }, 400);
    try {
      return c.json(await fetchSchoologyEvents(session.uid, session, range, course ?? null));
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  // Dates from an imported school calendar, put on the student's own Schoology calendar too, and taken off again
  app.post("/events/mine", deps.requireSession, guard, async (c: any) => {
    const foreign = deps.fromOurApp(c);
    if (foreign) return foreign;
    const session = c.get("session");
    const events = parseOwnEvents(((await jsonBody(c)) as { events?: unknown } | null)?.events);
    if (!events) return c.json({ error: "bad_request" }, 400);
    try {
      const ids = await addOwnEvents(session.uid, session, events);
      return ids ? c.json({ ids }) : c.json({ error: "not_allowed" }, 403);
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });
  app.post("/events/mine/remove", deps.requireSession, guard, async (c: any) => {
    const foreign = deps.fromOurApp(c);
    if (foreign) return foreign;
    const session = c.get("session");
    const ids = ((await jsonBody(c)) as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_ADDED_EVENTS || !ids.every((id) => SCHOOLOGY_ID_RE.test(String(id)))) return c.json({ error: "bad_request" }, 400);
    try {
      return c.json({ removed: await removeOwnEvents(session.uid, session, [...new Set(ids.map(String))]) });
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  app.get("/folders", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const course = c.req.query("course") ?? "";
    if (!SCHOOLOGY_ID_RE.test(course)) return c.json({ error: "bad_request" }, 400);
    try {
      return c.json({ course, ...(await fetchSchoologyFolders(course, session)) });
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  app.get("/gradebook", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const course = c.req.query("course") ?? "";
    if (!SCHOOLOGY_ID_RE.test(course)) return c.json({ error: "bad_request" }, 400);
    try {
      return c.json(await fetchSchoologyGradebook(session.uid, course, session, await schoologyZone(session, deps.studentTimeZone(c))));
    } catch (error) {
      if (error instanceof SchoologyError && error.status === 404) return c.json({ error: "not_found" }, 404);
      return schoologyFailure(c, error);
    }
  });

  return app;
}

/**
 * Schoology private messages.
 * Sending (POST) must come from our own app (deps.fromOurApp).
 */
export function messagesRoutes(deps: ExtrasDeps) {
  const app = new Hono<{ Variables: { session: SessionData } }>();

  const guard = async (c: any, next: () => Promise<void>) => {
    c.header("Cache-Control", "private, no-store");
    if (c.req.method === "POST") {
      const foreign = deps.fromOurApp(c);
      if (foreign) return foreign;
    }
    const session = c.get("session");
    if (isDemoSession(session)) return c.json({ error: "not_available_in_demo" }, 403);
    await next();
  };

  app.get("/", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    try {
      return c.json(await loadConversations(session, session.uid));
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  app.get("/thread", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const id = c.req.query("id") ?? "";
    if (!ID_RE.test(id)) return c.json({ error: "bad_request" }, 400);
    // ?peek=1: the Messages list reading a conversation's newest message in the background. Schoology
    // marks a thread read when it's viewed; a peek leaves it as it was.
    const peek = c.req.query("peek") === "1";
    try {
      const rows = await getThread(id, session, { keepUnread: peek });
      if (!rows) return c.json({ error: "not_found" }, 404);
      return c.json(adaptThread(id, rows, session.uid, deps.studentTimeZone(c)));
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  app.get("/recipients", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    try {
      return c.json({ recipients: adaptRecipients(await getRecipients(session)) });
    } catch (error) {
      // Not allowed to list them (some districts, some personal keys): nobody to show, not a failure.
      if (refused(error)) return c.json({ recipients: [] });
      return schoologyFailure(c, error);
    }
  });

  // Add contacts: people in Schoology by name (GET /messages/people?q=, &scope=school for just their own campus)
  app.get("/people", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    try {
      return c.json({ people: await searchPeople(session, String(c.req.query("q") ?? ""), { mySchool: c.req.query("scope") === "school" }) });
    } catch (error) {
      if (refused(error)) return c.json({ people: [] });
      return schoologyFailure(c, error);
    }
  });

  // Can this student message these people? (GET /messages/can?ids=1,2,3) Schoology's send_message for each.
  app.get("/can", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const ids = String(c.req.query("ids") ?? "").split(",").map((x) => x.trim()).filter((x) => ID_RE.test(x));
    if (!ids.length || ids.length > MAX_RECIPIENTS) return c.json({ error: "bad_request" }, 400);
    c.header("Cache-Control", "private, no-store");
    try {
      return c.json(await canMessage(session, ids));
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  // Who someone is (GET /messages/who?ids=1,2): their Position, else their role. &about=1: their profile, for a contact card
  app.get("/who", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const ids = String(c.req.query("ids") ?? "").split(",").map((x) => x.trim()).filter((x) => ID_RE.test(x));
    if (!ids.length || ids.length > 10) return c.json({ error: "bad_request" }, 400);
    c.header("Cache-Control", "private, no-store");
    try {
      return c.json({ who: await whoAre(session, ids, c.req.query("about") === "1") });
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  app.post("/", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const parsed = parseNewMessage(await jsonBody(c), session.uid);
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    try {
      const sent = await sendNewMessage(session, parsed);
      if (!sent.ok) return c.json({ error: sent.error }, 403);
      return c.json({ ok: true, id: sent.id });
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  // Mark as read / unread, on Schoology too: { id, unread: true | false }
  app.post("/status", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const body = (await jsonBody(c)) as { id?: unknown; unread?: unknown } | null;
    const id = typeof body?.id === "string" || typeof body?.id === "number" ? String(body.id) : "";
    if (!ID_RE.test(id) || typeof body?.unread !== "boolean") return c.json({ error: "bad_request" }, 400);
    try {
      const done = await setThreadStatus(id, body.unread, session);
      return done ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
    } catch (error) {
      if (refused(error)) return c.json({ error: "not_allowed" }, 403);
      return schoologyFailure(c, error);
    }
  });

  app.post("/delete", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const body = (await jsonBody(c)) as { id?: unknown } | null;
    const id = typeof body?.id === "string" || typeof body?.id === "number" ? String(body.id) : "";
    if (!ID_RE.test(id)) return c.json({ error: "bad_request" }, 400);
    try {
      const gone = await deleteThread(id, session);
      return gone ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
    } catch (error) {
      if (refused(error)) return c.json({ error: "not_allowed" }, 403);
      return schoologyFailure(c, error);
    }
  });

  app.post("/reply", deps.requireSession, guard, async (c: any) => {
    const session = c.get("session");
    const parsed = parseReply(await jsonBody(c));
    if (!parsed.ok) return c.json({ error: parsed.error }, 400);
    try {
      const sent = await sendReply(session, session.uid, parsed);
      if (!sent.ok) return c.json({ error: sent.error }, sent.error === "not_found" ? 404 : 409);
      return c.json({ ok: true });
    } catch (error) {
      return schoologyFailure(c, error);
    }
  });

  return app;
}
