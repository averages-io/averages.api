// Per-page extras: what some pages need beyond GET /data/bundle.

import { adaptCourses, adaptSchoologyGradebook, clip, discussionsAsWork, relativeTime, schoologyTime, toPlainText } from "./adapt.ts";
import { emojiToNames, namesToEmoji } from "./emoji.ts";
import type { GradebookCategory } from "./adapt.ts";
import type { Credentials } from "./oauth.ts";
import { photoAddress, realPhoto } from "./photos.ts";
import { getAssignments, getDiscussions, getSections, listOf, SchoologyError, schoologyGet, schoologyPost, schoologyRequest } from "./schoology.ts";

type Raw = Record<string, any>;

export const MAX_SECTIONS = 12;
export const SCHOOLOGY_CONCURRENCY = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A title that says quiz, test or exam marks an event as a test, for Home's "Next test". */
function itemType(title: string): "assignment" | "assessment" {
  return /\b(quiz|quizzes|test|exam|midterm)\b/i.test(title) ? "assessment" : "assignment";
}
/** Schoology ids are plain numbers. */
export const SCHOOLOGY_ID_RE = /^\d{1,20}$/;

/** Runs `fn` over `items`, at most `limit` at a time. */
export async function runPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Schoology refused to show this (401/403): "nothing here" for an extra, not a failure. */
export function refused(error: unknown): boolean {
  return error instanceof SchoologyError && (error.status === 401 || error.status === 403);
}

export interface ExtraCourse {
  id: string;
  name: string;
  color: string;
}

/** The student's first 12 classes (same as the bundle), names and colors only. */
export async function schoologyCourses(uid: string, creds: Credentials): Promise<ExtraCourse[]> {
  const { COURSES } = adaptCourses(await getSections(uid, creds), []);
  return COURSES.slice(0, MAX_SECTIONS).map((c) => ({ id: c.id, name: c.name, color: c.color }));
}

/* ── People ────────────────────────────────────────────────────────────── */

export interface Teacher {
  id: string;
  name: string;
  /** Their Schoology picture when it's a real upload (src/photos.ts), or "". */
  photo?: string;
}

export interface PeopleAnswer {
  platform: "schoology";
  TEACHERS: Record<string, { name: string; course: string; color: string; photo: string }>;
  CONTACTS: {
    id: string;
    name: string;
    role: string;
    dept: string;
    school: string;
    email: string;
    phone: string;
    color: string;
    /** Their Schoology picture when it's a real upload, not a default or built-in avatar (src/photos.ts), or "". */
    photo: string;
    category: "myTeachers";
    courses: string[];
  }[];
  courseTeachers: Record<string, string>;
  needsPermission: boolean;
  partial: boolean;
}

export async function getAdminEnrollments(sectionId: string, creds: Credentials): Promise<Raw[]> {
  const payload = await schoologyGet(`/sections/${sectionId}/enrollments`, creds, { type: "admin", limit: 50 });
  return listOf(payload, "enrollment");
}

/**
 * A section's teachers from its enrollments: admins only (admin = 1), active
 * ones (status 1 when given), never the student themself. Everyone else is
 * dropped here even though the request already asked for admins only.
 */
export function teacherRows(enrollments: Raw[], me: string): Teacher[] {
  const out: Teacher[] = [];
  for (const e of enrollments) {
    if (String(e?.admin ?? "") !== "1") continue;
    if (e?.status !== undefined && e?.status !== null && String(e.status) !== "1") continue;
    const id = String(e?.uid ?? "");
    if (!SCHOOLOGY_ID_RE.test(id) || id === me || out.some((t) => t.id === id)) continue;
    const name = clip(toPlainText(e?.name_display ?? "") || toPlainText(`${e?.name_first ?? ""} ${e?.name_last ?? ""}`), 120) || "Teacher";
    out.push({ id, name, photo: photoAddress(e?.picture_url) });
  }
  return out;
}

/**
 * The people answer, the same for both platforms. `byCourse[id]` is that
 * class's teachers, or null when they couldn't be read (partial). A teacher
 * of several classes is one contact whose `dept` lists the classes; the
 * course card shows up to two teachers' names.
 */
export function adaptPeople(platform: "schoology", courses: ExtraCourse[], byCourse: Record<string, Teacher[] | null>, needsPermission = false): PeopleAnswer {
  const TEACHERS: PeopleAnswer["TEACHERS"] = {};
  const contacts = new Map<string, PeopleAnswer["CONTACTS"][number] & { names: string[] }>();
  const courseTeachers: Record<string, string> = {};
  let partial = false;
  for (const course of courses) {
    const teachers = byCourse[course.id];
    if (teachers === null || teachers === undefined) {
      if (teachers === null) partial = true;
      continue;
    }
    if (teachers.length) courseTeachers[course.id] = teachers.slice(0, 2).map((t) => t.name).join(", ");
    for (const t of teachers) {
      let contact = contacts.get(t.id);
      if (!contact) {
        contact = { id: t.id, name: t.name, role: "Teacher", dept: "", school: "", email: "", phone: "", color: course.color, photo: t.photo || "", category: "myTeachers", courses: [], names: [] };
        contacts.set(t.id, contact);
        TEACHERS[t.id] = { name: t.name, course: course.id, color: course.color, photo: t.photo || "" };
      }
      if (!contact.courses.includes(course.id)) {
        contact.courses.push(course.id);
        contact.names.push(course.name);
      }
    }
  }
  const CONTACTS = [...contacts.values()].map(({ names, ...c }) => ({ ...c, dept: clip(names.join(", "), 200) }));
  return { platform, TEACHERS, CONTACTS, courseTeachers, needsPermission, partial };
}

/** Ids of a section's teachers (its active admins), or an empty set when Schoology won't say. */
export async function sectionTeacherIds(sectionId: string, creds: Credentials & { uid?: string }): Promise<Set<string>> {
  try {
    return new Set(teacherRows(await getAdminEnrollments(sectionId, creds), String(creds.uid ?? "")).map((t) => t.id));
  } catch {
    return new Set();
  }
}

export async function fetchSchoologyPeople(uid: string, creds: Credentials, opts: { emails?: boolean; photos?: boolean } = {}): Promise<PeopleAnswer> {
  const courses = await schoologyCourses(uid, creds);
  const byCourse: Record<string, Teacher[] | null> = {};
  await runPool(courses, SCHOOLOGY_CONCURRENCY, async (course) => {
    try {
      byCourse[course.id] = teacherRows(await getAdminEnrollments(course.id, creds), uid);
    } catch (error) {
      byCourse[course.id] = refused(error) ? [] : null;
    }
  });
  const answer = adaptPeople("schoology", courses, byCourse);
  // Faculty pictures (a Plus perk while billing is on: src/photos.ts facultyPhotosOn). A built-in avatar looks like a
  // real upload by its address, so each PNG is checked once (cached).
  await runPool(answer.CONTACTS.filter((c) => c.photo), SCHOOLOGY_CONCURRENCY, async (c) => {
    c.photo = opts.photos === false ? "" : await realPhoto(c.photo);
    if (answer.TEACHERS[c.id]) answer.TEACHERS[c.id].photo = c.photo;
  });
  // Teachers' school emails: Schoology shows a student their teachers' primary email on the profile (GET /users/{id}),
  // when the teacher's privacy allows it. Only what Schoology already shows them; empty otherwise. (Ask A.I. skips these
  // reads unless the question asks how to reach a teacher.)
  if (opts.emails !== false) await runPool(answer.CONTACTS.slice(0, 12), SCHOOLOGY_CONCURRENCY, async (c) => {
    try {
      const u: any = await schoologyGet(`/users/${c.id}`, creds);
      if (String(u?.uid ?? u?.id ?? "") === c.id) c.email = schoolEmail(u?.primary_email);
    } catch {
      /* no email, as before */
    }
  });
  return answer;
}

/** A school email as Schoology gives it, or "": one plain address, nothing else. */
export function schoolEmail(value: unknown): string {
  const v = typeof value === "string" ? value.trim() : "";
  return v.length <= 254 && /^[^\s@<>()",;:]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v) ? v : "";
}

export interface Classmate {
  id: string;
  name: string;
  /** "" from Schoology (students' Schoology pictures aren't shown); a photo they share on Averages.io, when they do. */
  photo: string;
}

/** Most classmates listed per class (Schoology's own page size). */
export const MAX_CLASSMATES = 200;

export async function getMemberEnrollments(sectionId: string, creds: Credentials): Promise<Raw[]> {
  const payload = await schoologyGet(`/sections/${sectionId}/enrollments`, creds, { type: "member", limit: MAX_CLASSMATES });
  return listOf(payload, "enrollment");
}

/** A section's students from its enrollments: not admins, active ones, never the student themself. */
export function classmateRows(enrollments: Raw[], me: string): Classmate[] {
  const out: Classmate[] = [];
  for (const e of enrollments) {
    if (String(e?.admin ?? "0") === "1") continue;
    if (e?.status !== undefined && e?.status !== null && String(e.status) !== "1") continue;
    const id = String(e?.uid ?? "");
    if (!SCHOOLOGY_ID_RE.test(id) || id === me || out.some((t) => t.id === id)) continue;
    const name = clip(toPlainText(e?.name_display ?? "") || toPlainText(`${e?.name_first ?? ""} ${e?.name_last ?? ""}`), 120).trim();
    if (!name) continue;
    out.push({ id, name, photo: "" });   // never a student's Schoology picture: a photo they share on Averages.io fills in (src/media.ts)
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out.slice(0, MAX_CLASSMATES);
}

export interface ClassmatesAnswer {
  /** Section id -> its classmates. A class whose list couldn't be read is left out (and `partial`). */
  CLASSMATES: Record<string, Classmate[]>;
  partial: boolean;
  needsPermission: boolean;
}

export async function fetchSchoologyClassmates(uid: string, creds: Credentials): Promise<ClassmatesAnswer> {
  const courses = await schoologyCourses(uid, creds);
  const CLASSMATES: Record<string, Classmate[]> = {};
  let partial = false;
  await runPool(courses, SCHOOLOGY_CONCURRENCY, async (course) => {
    try {
      CLASSMATES[course.id] = classmateRows(await getMemberEnrollments(course.id, creds), uid);
    } catch (error) {
      // A school that hides rosters from students: an empty class, not an error.
      if (refused(error)) CLASSMATES[course.id] = [];
      else partial = true;
    }
  });
  return { CLASSMATES, partial, needsPermission: false };
}

/* ── Course updates ────────────────────────────────────────────────────── */

export interface CourseUpdate {
  from: string;
  courseId: string;
  body: string;
  when: string;
  unread: boolean;
  id: string;
  at: number;
}

export async function getSectionUpdates(sectionId: string, creds: Credentials): Promise<Raw[]> {
  return listOf(await schoologyGet(`/sections/${sectionId}/updates`, creds, { limit: 5 }), "update");
}

/**
 * Home's and course home's Course updates for Schoology: each class's
 * newest posts, newest first, at most 30. Named by Schoology's display_name,
 * else the teacher's name from the class's admins, else "Classmate" (the
 * class's admins are known and the poster isn't one) or "Your teacher".
 * Posted in the last 24 hours counts as unread.
 */
export function adaptUpdates(
  updates: Record<string, Raw[] | null>,
  admins: Record<string, Teacher[] | null>,
  now: number = Date.now(),
  me = ""
): { COURSE_UPDATES: CourseUpdate[]; partial: boolean } {
  const out: CourseUpdate[] = [];
  let partial = false;
  for (const [courseId, list] of Object.entries(updates)) {
    if (list === null) {
      partial = true;
      continue;
    }
    const known = admins[courseId] ?? null;
    for (const u of list) {
      const id = String(u?.id ?? "");
      if (!SCHOOLOGY_ID_RE.test(id)) continue;
      const body = clip(toPlainText(u?.body ?? ""), 280);
      if (!body) continue;
      const at = schoologyTime(u?.created ?? u?.last_updated) ?? 0;
      const uid = String(u?.uid ?? "");
      const admin = known?.find((t) => t.id === uid);
      const from =
        clip(toPlainText(u?.display_name ?? ""), 120) ||
        (me && uid === me ? "You" : "") ||
        admin?.name ||
        (known && known.length > 0 && !admin ? "Classmate" : "Your teacher");
      out.push({ from, courseId, body, when: at ? relativeTime(String(Math.floor(at / 1000)), now) : "", unread: at > now - DAY_MS, id, at });
    }
  }
  out.sort((a, b) => b.at - a.at);
  return { COURSE_UPDATES: out.slice(0, 30), partial };
}

export async function fetchSchoologyUpdates(uid: string, creds: Credentials, now = Date.now()) {
  const courses = await schoologyCourses(uid, creds);
  const updates: Record<string, Raw[] | null> = {};
  await runPool(courses, SCHOOLOGY_CONCURRENCY, async (course) => {
    try {
      updates[course.id] = await getSectionUpdates(course.id, creds);
    } catch (error) {
      updates[course.id] = refused(error) ? [] : null;
    }
  });
  // The teachers' names, only for classes with a post that doesn't carry one.
  const needNames = courses.filter((c) => (updates[c.id] ?? []).some((u) => !toPlainText(u?.display_name ?? "")));
  const admins: Record<string, Teacher[] | null> = {};
  await runPool(needNames, SCHOOLOGY_CONCURRENCY, async (course) => {
    try {
      admins[course.id] = teacherRows(await getAdminEnrollments(course.id, creds), uid);
    } catch {
      admins[course.id] = null; // unknown: their posts say "Your teacher"
    }
  });
  return adaptUpdates(updates, admins, now, uid);
}

/* ── Events ────────────────────────────────────────────────────────────── */

export interface CalendarEvent {
  id: string;
  title: string;
  date: string;
  time?: string;
  allDay: boolean;
  source: string;
  type: "assignment" | "discussion" | "assessment" | "teacher";
  points?: number;
  desc: string;
  createdBy: string;
  /** On the student's own Schoology calendar: they added it, or a calendar import did. */
  mine?: true;
  assignmentId?: string;
  assignmentTitle?: string;
}

export const MAX_RANGE_DAYS = 400;
export const MAX_EVENTS = 1500;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayNumber(date: string): number | null {
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms / DAY_MS;
}

/** The calendar range from the query: two real YYYY-MM-DD dates, start first, at most 400 days apart. */
export function parseRange(start: unknown, end: unknown): { start: string; end: string } | null {
  if (typeof start !== "string" || typeof end !== "string") return null;
  const a = dayNumber(start);
  const b = dayNumber(end);
  if (a === null || b === null || b < a || b - a > MAX_RANGE_DAYS) return null;
  return { start, end };
}

/** "15:00:00" -> "3:00 PM". */
function clock(hours: number, minutes: number): string {
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

const SCHOOLOGY_EVENT_TYPE: Record<string, CalendarEvent["type"]> = {
  assignment: "assignment",
  discussion: "discussion",
  assessment: "assessment",
  quiz: "assessment",
  test: "assessment",
  event: "teacher",
};

export async function getSectionEvents(sectionId: string, creds: Credentials, range: { start: string; end: string }): Promise<Raw[]> {
  return listOf(await schoologyGet(`/sections/${sectionId}/events`, creds, { start_date: range.start, end_date: range.end, limit: 200 }), "event");
}

export async function getUserEvents(uid: string, creds: Credentials, range: { start: string; end: string }): Promise<Raw[]> {
  return listOf(await schoologyGet(`/users/${uid}/events`, creds, { start_date: range.start, end_date: range.end, limit: 200 }), "event");
}

/**
 * One Schoology event in the calendar's shape. `start` is the wall-clock
 * "YYYY-MM-DD HH:MM:SS" Schoology shows the student, used as-is (the same
 * way the bundle reads due dates). Gradable items carry their assignment id
 * for "Open Assignment": the event's `assignment_id` when Schoology gives
 * one, else its own id (Schoology lists an assignment on the calendar under
 * the assignment's id).
 */
export function schoologyEvent(e: Raw, source: string): CalendarEvent | null {
  const id = String(e?.id ?? "");
  if (!SCHOOLOGY_ID_RE.test(id)) return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(e?.start ?? ""));
  if (!m || dayNumber(m[1]) === null) return null;
  const title = clip(namesToEmoji(toPlainText(e?.title ?? "")), 200) || "Untitled";
  const allDay = ["1", "true"].includes(String(e?.all_day ?? "").toLowerCase()) || !m[2];
  let type = SCHOOLOGY_EVENT_TYPE[String(e?.type ?? "").toLowerCase()] ?? "teacher";
  if (type === "assignment") type = itemType(title);
  const gradable = type !== "teacher" && source !== "school";
  const assignmentId = String(e?.assignment_id ?? e?.grade_item_id ?? id);
  const points = Number(e?.max_points);
  const event: CalendarEvent = {
    id: `s-${id}`,
    title,
    date: m[1],
    allDay,
    source,
    type,
    desc: clip(namesToEmoji(toPlainText(String(e?.description ?? "").slice(0, 4000))), 400),
    createdBy: "",
  };
  if (source === "school" && String(e?.realm ?? "").toLowerCase() === "user") event.mine = true;
  if (!allDay) event.time = clock(Number(m[2]), Number(m[3]));
  if (gradable && Number.isFinite(points) && points > 0) event.points = points;
  if (gradable && SCHOOLOGY_ID_RE.test(assignmentId)) {
    event.assignmentId = assignmentId;
    event.assignmentTitle = title;
  }
  return event;
}

function minutesOf(time: string | undefined): number {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(time ?? "");
  if (!m) return -1;
  return ((Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0)) * 60 + Number(m[2]);
}

function sortEvents(events: CalendarEvent[]): void {
  events.sort((a, b) => a.date.localeCompare(b.date) || Number(b.allDay) - Number(a.allDay) || minutesOf(a.time) - minutesOf(b.time) || a.title.localeCompare(b.title));
}

/**
 * The calendar for Schoology: each class's events (source = the class) and
 * the student's own calendar (`/users/{uid}/events`: a class event there
 * counts for that class, anything else is "school"), each event once, in the
 * range, sorted by day and time.
 */
export function adaptSchoologyEvents(input: {
  bySection: Record<string, Raw[] | null>;
  user: Raw[] | null;
  courses: string[];
  range: { start: string; end: string };
}): { EVENTS: CalendarEvent[]; partial: boolean } {
  const events: CalendarEvent[] = [];
  const seen = new Set<string>();
  let partial = input.user === null;
  const inRange = (e: CalendarEvent) => e.date >= input.range.start && e.date <= input.range.end;
  const add = (raw: Raw, source: string) => {
    if (events.length >= MAX_EVENTS) {
      partial = true;
      return;
    }
    const e = schoologyEvent(raw, source);
    if (!e || seen.has(e.id) || !inRange(e)) return;
    seen.add(e.id);
    events.push(e);
  };
  for (const [section, list] of Object.entries(input.bySection)) {
    if (list === null) {
      partial = true;
      continue;
    }
    if (list.length >= 200) partial = true; // a full page: there may be more
    for (const raw of list) add(raw, section);
  }
  const mine = new Set(input.courses);
  for (const raw of input.user ?? []) {
    const section = String(raw?.section_id ?? "");
    add(raw, mine.has(section) ? section : "school");
  }
  if ((input.user?.length ?? 0) >= 200) partial = true;
  sortEvents(events);
  return { EVENTS: events, partial };
}

export async function fetchSchoologyEvents(uid: string, creds: Credentials, range: { start: string; end: string }, course: string | null) {
  // One class (course home): that class's events only.
  const courses = course ? [course] : (await schoologyCourses(uid, creds)).map((c) => c.id);
  const bySection: Record<string, Raw[] | null> = {};
  let user: Raw[] | null = [];
  const tasks: (() => Promise<void>)[] = courses.map((id) => async () => {
    try {
      bySection[id] = await getSectionEvents(id, creds, range);
    } catch (error) {
      // One class asked for by id that can't be read is the answer's failure, not a gap in it.
      if (course) throw error;
      bySection[id] = refused(error) ? [] : null;
    }
  });
  if (!course) {
    try {
      user = await getUserEvents(uid, creds, range);
    } catch (error) {
      user = refused(error) ? [] : null;
    }
    const mine = new Set(courses);
    if (user && user.length && user.some((e) => mine.has(String(e?.section_id ?? "")))) {
      return adaptSchoologyEvents({ bySection: {}, user, courses, range });
    }
  }
  await runPool(tasks, SCHOOLOGY_CONCURRENCY, (task) => task());
  return adaptSchoologyEvents({ bySection, user, courses, range });
}

/** The most dates one request adds to the student's Schoology calendar (each is a call to Schoology). */
export const MAX_ADDED_EVENTS = 30;
export interface OwnEvent {
  title: string;
  desc: string;
  /** First and last day, "YYYY-MM-DD" (the same day for one day). */
  start: string;
  end: string;
}

/** The dates to add from a request, or null when any of it isn't well formed. */
export function parseOwnEvents(value: unknown): OwnEvent[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_ADDED_EVENTS) return null;
  const out: OwnEvent[] = [];
  for (const v of value) {
    const title = typeof v?.title === "string" ? v.title.trim() : "", start = String(v?.start ?? ""), end = String(v?.end ?? start), a = dayNumber(start), b = dayNumber(end);
    if (!title || title.length > 200 || a === null || b === null || b < a || b - a > 120) return null;
    out.push({ title, desc: typeof v?.desc === "string" ? v.desc.trim().slice(0, 400) : "", start, end });
  }
  return out;
}

/**
 * Adds all-day events to the student's own Schoology calendar (POST /users/{uid}/events): each one's id, "" for one
 * that didn't go in. Null when Schoology doesn't let them add events at all. The app's own saved dates stay the real
 * copy: a day off is only an event with a name to Schoology.
 */
export async function addOwnEvents(uid: string, creds: Credentials, events: OwnEvent[]): Promise<string[] | null> {
  const ids = events.map(() => "");
  let no = false;
  await runPool(events.map((e, i) => async () => {
    if (no) return;
    const several = e.end !== e.start;
    try {
      const made = await schoologyPost<Raw>(`/users/${uid}/events`, creds, { title: emojiToNames(e.title), description: emojiToNames(e.desc), start: `${e.start} 00:00:00`, has_end: several ? 1 : 0, ...(several ? { end: `${e.end} 00:00:00` } : {}), all_day: 1, type: "event", rsvp: 0, comments_enabled: 0 });
      const id = String(made?.id ?? "");
      if (SCHOOLOGY_ID_RE.test(id)) ids[i] = id;
    } catch (error) {
      if (refused(error)) no = true;
      else console.error("own_event_failed", error instanceof SchoologyError ? error.status : "error");
    }
  }), 3, (task) => task());
  return no && ids.every((id) => !id) ? null : ids;
}

/** Takes events off the student's own Schoology calendar. One already gone counts as removed. */
export async function removeOwnEvents(uid: string, creds: Credentials, ids: string[]): Promise<number> {
  let gone = 0;
  await runPool(ids.map((id) => async () => {
    try {
      await schoologyRequest("DELETE", `/users/${uid}/events/${id}`, creds);
      gone++;
    } catch (error) {
      if (error instanceof SchoologyError && error.status === 404) gone++;
      else console.error("own_event_remove_failed", error instanceof SchoologyError ? error.status : "error");
    }
  }), 3, (task) => task());
  return gone;
}

/* ── Folders ───────────────────────────────────────────────────────────── */

export interface Folder {
  id: string;
  title: string;
  parent: string;
  color: string;
}

/** One thing in a class's folders, for the Materials list: `kind:id`, its title, and its folder ("" = top level). */
export interface FolderEntry {
  key: string;
  title: string;
  folder: string;
}

export interface FoldersAnswer {
  folders: Folder[];
  placement: Record<string, string>;
  /** Everything listed in the folders, top level included (at most MAX_FOLDER_ENTRIES). */
  items?: FolderEntry[];
  partial: boolean;
  needsPermission?: boolean;
}

export const MAX_FOLDERS = 40;
export const MAX_FOLDER_ENTRIES = 400;

/** Schoology folder item types, as the Files/Materials items' kinds (`assignment`, `document`). */
const ITEM_KIND: Record<string, string> = { assignment: "assignment", assessment: "assignment", assessment_v2: "assignment", document: "document" };

/** A folder's own color, when it's a plain color name or hex value. */
function folderColor(value: unknown): string {
  const c = String(value ?? "").trim();
  return /^(#[0-9a-f]{6}|[a-z]{3,16})$/i.test(c) ? c.toLowerCase() : "";
}

/** The items in a folder answer (`folder-item`, as an array, one object, or nested once). */
function folderItems(payload: unknown): Raw[] {
  if (!payload || typeof payload !== "object") return [];
  const value = (payload as Raw)["folder-item"];
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const inner = (value as Raw)["folder-item"];
    if (inner !== undefined) return Array.isArray(inner) ? inner : inner && typeof inner === "object" ? [inner] : [];
    return [value as Raw];
  }
  return [];
}

/** One folder's subfolders and the other things in it (by `kind:id`). */
export function parseFolder(payload: unknown): { folders: { id: string; title: string; color: string }[]; items: string[] } {
  const folders: { id: string; title: string; color: string }[] = [];
  const items: string[] = [];
  for (const item of folderItems(payload)) {
    const id = String(item?.id ?? "");
    if (!SCHOOLOGY_ID_RE.test(id) || String(item?.published ?? "1") === "0") continue;
    const type = String(item?.type ?? "").toLowerCase();
    if (type === "folder") {
      folders.push({ id, title: clip(toPlainText(item?.title ?? ""), 120) || "Folder", color: folderColor(item?.color) });
      continue;
    }
    const kind = ITEM_KIND[type] ?? (/^[a-z][a-z_-]{0,30}$/.test(type) ? type : "");
    if (kind) items.push(`${kind}:${id}`);
  }
  return { folders, items };
}

/** The titles of a folder's things (not subfolders), by `kind:id`, the same keys as parseFolder's items. */
export function folderItemTitles(payload: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of folderItems(payload)) {
    const id = String(item?.id ?? "");
    if (!SCHOOLOGY_ID_RE.test(id) || String(item?.published ?? "1") === "0") continue;
    const type = String(item?.type ?? "").toLowerCase();
    if (type === "folder") continue;
    const kind = ITEM_KIND[type] ?? (/^[a-z][a-z_-]{0,30}$/.test(type) ? type : "");
    if (kind) out[`${kind}:${id}`] = clip(toPlainText(item?.title ?? ""), 200);
  }
  return out;
}

export async function getFolder(sectionId: string, folderId: string, creds: Credentials): Promise<Raw> {
  // Schoology's docs call this a course id; in content URLs the `courses` realm is the section.
  return schoologyGet<Raw>(`/courses/${sectionId}/folder/${folderId}`, creds);
}

/**
 * A class's folders for Materials, walked breadth first from the root
 * (folder 0), at most 40 folders read, 3 at a time. A class with no folders
 * (the root answers 404, or isn't shown to students) has none. An item not
 * in `placement` sits at the top level.
 */
export async function fetchSchoologyFolders(sectionId: string, creds: Credentials): Promise<FoldersAnswer> {
  const folders: Folder[] = [];
  const placement: Record<string, string> = {};
  const items: FolderEntry[] = [];
  let partial = false;
  let read = 0;
  let level = ["0"];
  while (level.length) {
    const next: string[] = [];
    const room = MAX_FOLDERS - read;
    if (room <= 0) {
      partial = true; // listed, but what's inside them isn't known
      break;
    }
    if (level.length > room) partial = true;
    const batch = level.slice(0, room);
    read += batch.length;
    const pages: Record<string, ReturnType<typeof parseFolder> | null> = {};
    const titles: Record<string, Record<string, string>> = {};
    await runPool(batch, SCHOOLOGY_CONCURRENCY, async (folderId) => {
      try {
        const raw = await getFolder(sectionId, folderId, creds);
        pages[folderId] = parseFolder(raw);
        titles[folderId] = folderItemTitles(raw);
      } catch (error) {
        const none = error instanceof SchoologyError && [401, 403, 404].includes(error.status);
        if (folderId === "0") {
          if (none) {
            pages[folderId] = { folders: [], items: [] };
            return;
          }
          throw error;
        }
        pages[folderId] = null;
        partial = true;
      }
    });
    for (const folderId of batch) {
      const page = pages[folderId];
      if (!page) continue;
      for (const f of page.folders) {
        if (folders.some((x) => x.id === f.id)) continue;
        folders.push({ id: f.id, title: f.title, parent: folderId === "0" ? "" : folderId, color: f.color });
        next.push(f.id);
      }
      if (folderId !== "0") for (const key of page.items) placement[key] ??= folderId;
      for (const key of page.items) {
        if (items.some((x) => x.key === key)) continue;
        if (items.length >= MAX_FOLDER_ENTRIES) {
          partial = true;
          break;
        }
        items.push({ key, title: titles[folderId]?.[key] ?? "", folder: folderId === "0" ? "" : folderId });
      }
    }
    level = next;
  }
  return { folders, placement, items, partial };
}

/* ── Gradebook ─────────────────────────────────────────────────────────── */

export async function getGradingCategories(sectionId: string, creds: Credentials): Promise<Raw[]> {
  return listOf(await schoologyGet(`/sections/${sectionId}/grading_categories`, creds), "grading_category");
}

export async function getSectionGrades(uid: string, sectionId: string, creds: Credentials): Promise<Raw[]> {
  return listOf(await schoologyGet(`/users/${uid}/grades`, creds, { section_id: sectionId }), "section");
}

/**
 * One class's Grades tab with exact category names and weights (3 calls at
 * once): the section's grading categories, the student's grades in it and
 * its assignments. The assignments are required; without the categories the
 * grades payload's own list is used, and without the grades nothing shows a
 * score (both make the answer partial unless Schoology refused them).
 */
export async function fetchSchoologyGradebook(uid: string, sectionId: string, creds: Credentials, tz?: string): Promise<{ GRADEBOOK: Record<string, { categories: GradebookCategory[] }>; partial: boolean }> {
  let partial = false;
  const soft = <T>(p: Promise<T>): Promise<T | null> =>
    p.catch((error) => {
      if (!refused(error)) partial = true;
      return null;
    });
  const [categories, grades, list, discussions] = await Promise.all([
    soft(getGradingCategories(sectionId, creds)),
    soft(getSectionGrades(uid, sectionId, creds)),
    getAssignments(sectionId, creds),
    getDiscussions(sectionId, creds).catch(() => []),
  ]);
  const assignments = list.concat(discussionsAsWork(discussions));
  const gradeEntry = (grades ?? []).find((g) => String(g?.section_id ?? g?.id ?? "") === sectionId);
  return {
    GRADEBOOK: { [sectionId]: adaptSchoologyGradebook({ categories: categories && categories.length ? categories : null, gradeEntry, assignments, tz }) },
    partial: partial || list.length >= 200,
  };
}
