// Ask A.I.'s tools: the same lookups the app's own search has, run by our code over the student's Schoology data.
// The model only picks a tool and its filters; the reading, filtering, sorting and counting are ours, so the
// answer's list is exact. Each tool is offered only when its permission was ticked, and reads only what it needs
// (a question about one class reads that class). Every Schoology request a tool makes is noted for the steps.

import type { AskRef, Perm } from "./ask.ts";
import { loadTerms, periodInfo, type Term } from "./terms.ts";
import { adaptCourses, adaptCourseFiles, attachedFiles, assignmentScore, adaptMessages, adaptAssignmentDetail, GPA_SCALE, computeProjectedGPA, gradeRows, letterFromPct, scoreOf, gradingRules, gradedExtra } from "./adapt.ts";
import { getAssignment, getAssignmentsWithAttachments, getDiscussions, getDocuments, getGrades, getMessages, getSections, type TraceEntry } from "./schoology.ts";
import { fetchSchoologyEvents, fetchSchoologyPeople, fetchSchoologyUpdates, getAdminEnrollments, folderItemTitles, getFolder, getGradingCategories, parseFolder, teacherRows } from "./extras.ts";
import { getThread } from "./messages.ts";
import { adaptHistory, getHistory, submittedFiles, turnInAssignments, type SubmittedFile } from "./submit.ts";
import type { Credentials } from "./oauth.ts";
import { ACCESS_DENIED, readCmd } from "./shellCmd.ts";
import { subjectClasses } from "./subjects.ts";
import { mathEval, tidyExpr } from "./askMath.ts";
import { wallClock } from "./timeZone.ts";

type Raw = Record<string, any>;
const DAY = 86_400_000;
/**
 * Schoology gives each student about 50 requests, refilled every 5 seconds: one question uses at most 45 of them, so
 * it never waits on itself (and the app's own reads have room). Only the turn-in histories can come near it.
 */
export const SCHOOLOGY_BUDGET = 45;
/** A course material's type for its icon, by what kind of thing it is (a document's comes from its file). */
const ICON_TYPE: Record<string, string> = { folder: "folder", page: "page", link: "link", discussion: "disc", assignment: "assignment" };
/** A Schoology document's type: its first file's extension, "link" for a link, otherwise none. */
function typeOfDoc(d: any): string {
  const f = attachedFiles(d)[0];
  if (f) return f.ext || f.name;
  const l = d?.attachments?.links?.link ?? d?.attachments?.links;
  return (Array.isArray(l) ? l.length : l && typeof l === "object") ? "link" : "";
}
/** How many course-material folders one lookup opens: about one class, or about every class. */
export const MATERIAL_FOLDERS_ONE = 16, MATERIAL_FOLDERS_ALL = 12;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const enc = encodeURIComponent;
const num = (n: number) => (Math.round(n * 100) / 100).toString();
const plain = (s: unknown, n = 200) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, n);
const dayLabel = (ms: number) => { const d = new Date(ms); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Tue, Dec 8 · 11:59 PM", the way a person says it (Schoology's times are the student's own clock). */
const whenLabel = (ms: number) => {
  const d = new Date(ms), h = d.getUTCHours(), m = d.getUTCMinutes();
  return `${WD[d.getUTCDay()]}, ${dayLabel(ms)}${h || m ? ` · ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}` : ""}`;
};
/** "in 4 days", "today", "2 days ago". */
const fromNow = (ms: number, now: number) => {
  const d = Math.round((Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth(), new Date(ms).getUTCDate()) - (now - (now % DAY))) / DAY);
  return d === 0 ? "today" : d === 1 ? "tomorrow" : d === -1 ? "yesterday" : d > 0 ? `in ${d} days` : `${-d} days ago`;
};
/** Schoology's "2026-12-11 08:00:00" (the student's own time) as ms. */
function dueMs(v: unknown): number | undefined {
  const m = String(v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return undefined;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  return Number.isFinite(ms) ? ms : undefined;
}

// ---------- what the model can call ----------

export type ToolName =
  | "list_classes" | "find_assignments" | "find_events" | "find_files" | "find_materials" | "get_gpa" | "find_turnins" | "find_teachers" | "find_updates" | "find_messages"
  // basic tools, like a shell over the student's school data
  | "ls" | "open_item" | "search" | "today" | "calculate"
  // what a student asks most
  | "find_drafts"
  | "recent_grades" | "missing_work" | "upcoming_tests" | "next_due" | "workload" | "study_plan" | "class_summary" | "class_schedule"
  | "grade_breakdown" | "what_it_takes" | "what_if" | "grade_trend" | "teacher_comments" | "predicted_grades" | "gpa_what_if" | "letter_for"
  | "check_turnin" | "find_discussions" | "ask_back" | "search_calendar"
  // about Ask A.I. itself: what it can do, and which boxes are ticked (no Schoology request)
  | "list_tools" | "available_permissions";
type Need = Perm | "messages";
/**
 * The ticks each tool needs (all of them; messages is the separate "Read your messages" switch). Every permission has
 * tools of its own. The basic tools need none themselves: what they open or list checks its own permission.
 */
export const TOOL_PERM: Record<ToolName, Need[]> = {
  list_classes: ["courses"], find_assignments: ["assignments"], find_events: ["calendar"], find_files: ["files"], find_materials: ["materials"],
  find_drafts: ["drafts"], get_gpa: ["gpa"], find_turnins: ["turnins"], find_teachers: ["contacts"], find_updates: ["updates"], find_messages: ["messages"],
  ls: [], open_item: [], search: [], today: [], calculate: [], letter_for: [], ask_back: [], list_tools: [], available_permissions: [],
  recent_grades: ["grades", "assignments"], missing_work: ["assignments", "grades"], upcoming_tests: ["assignments"], next_due: ["assignments"],
  workload: ["assignments"], study_plan: ["assignments"], class_summary: ["courses"], class_schedule: ["courses"],
  grade_breakdown: ["courses", "grades"], what_it_takes: ["courses", "grades"], what_if: ["courses", "grades"], grade_trend: ["grades"],
  teacher_comments: ["grades", "assignments"], predicted_grades: ["gpa"], gpa_what_if: ["gpa", "courses"], check_turnin: ["turnins"], find_discussions: ["assignments"],
  search_calendar: ["calendar"],
};
const CLASS = { type: "string", description: "A class named in the question (part of its name is fine). Leave out for every class." };
const ONE_CLASS = { type: "string", description: "The class (part of its name is fine)" };
const TARGET = { type: "string", description: "The grade wanted: a letter (A, B+) or a percent (90)" };
const POINTS = { type: "number", description: "What the assignment is worth in points, when the question says (else 100)" };
const CATEGORY = { type: "string", description: "Its grading category (Tests, Homework…), when the question says" };
const SPECS: Record<ToolName, { description: string; properties: Record<string, unknown> }> = {
  list_classes: { description: "The student's classes and each class's grade (when allowed): the current grading period's, or the one the question names (\"my fall grade\", \"Q2\"). For: a class's grade, my grades, how many or which classes, best or worst class.", properties: {
    class: CLASS, sort: { type: "string", enum: ["name", "grade_lowest", "grade_highest"] }, term: { type: "string", description: "A grading period the question names, in its own words: fall, spring, semester 1, Q2, last semester, whole year. Leave out for the current one." } } },
  find_assignments: { description: "The student's assignments, filtered and sorted exactly. For assignments, homework, tests, quizzes, labs, essays, projects, due dates, scores on assignments, best or worst scores, and assignments that have attachments.", properties: {
    class: CLASS,
    name: { type: "string", description: "Words from the assignment's title, when the question names one" },
    kind: { type: "string", enum: ["any", "test", "quiz", "homework", "project", "essay", "lab"] },
    status: { type: "string", enum: ["any", "graded", "not_graded", "past_due"], description: "past_due: the due date has passed and there is no grade yet" },
    due: { type: "string", enum: ["any", "today", "tomorrow", "this_week", "next_week", "upcoming", "past_week", "past_month"] },
    has_attachments: { type: "boolean", description: "Only assignments that have files or links attached" },
    score_below: { type: "number", description: "Only scores below this percent" },
    score_at_most: { type: "number", description: "Only scores of this percent or lower" },
    score_above: { type: "number", description: "Only scores above this percent" },
    score_at_least: { type: "number", description: "Only scores of this percent or higher" },
    sort: { type: "string", enum: ["lowest", "highest", "soonest", "latest"] },
    average: { type: "boolean", description: "Also work out the average of the scores found (for: what's my average)" } } },
  find_drafts: { description: "The student's drafts: Canva designs and Google Drive files (Docs, Slides, Sheets) they started from assignment files with Edit in Canva or Edit in Google Drive, newest edit first. For: what drafts do I have, my open drafts, what am I working on.", properties: {
    class: CLASS, app: { type: "string", enum: ["any", "canva", "gdrive"], description: "Only Canva designs or only Google Drive files" } } },
  find_events: { description: "Events on the student's calendar (class events, club events and due dates).", properties: {
    class: CLASS, when: { type: "string", enum: ["today", "tomorrow", "this_week", "next_week", "this_month"] } } },
  search_calendar: { description: "Search the student's whole calendar: Schoology's (class and club events, due dates, tests) and the school calendar they imported on the Calendar page (breaks, holidays, days off, school events like the end of a quarter or a minimum day). For: when is winter break, next day off, is there school on a day, when does the quarter end, events this month, when is an event.", properties: {
    source: { type: "string", enum: ["any", "school_calendar", "schoology"], description: "school_calendar: only dates imported from the school's calendar; schoology: only Schoology's calendar" },
    type: { type: "string", enum: ["any", "day_off", "event", "assignment", "test"], description: "day_off: breaks, holidays and days with no school; event: school, class and club events" },
    when: { type: "string", enum: ["today", "tomorrow", "this_week", "next_week", "this_month", "next_month", "upcoming", "past_month", "any"], description: "upcoming: from today on (the next 6 months)" },
    text: { type: "string", description: "Words from the event's name, when the question names one (winter, spring break, quarter)" },
    date: { type: "string", description: "One day the question asks about (Dec 25, 12/25, 2026-12-25, monday): only that day" },
    class: CLASS } },
  find_files: { description: "Search all of the student's files by name (names only, never what is inside them): files teachers posted in their classes, their own Canva designs and Google Drive files started from assignments (drafts), and the files they turned in. For: my files, find a file, my Canva files, my Google Docs, the PDF for a class, files I submitted.", properties: {
    class: CLASS, name: { type: "string", description: "Words from the file's name, or from the assignment it's on" },
    from: { type: "string", enum: ["any", "class", "drafts", "turned_in"], description: "class: files teachers posted; drafts: the student's own Canva and Google Drive files; turned_in: files the student submitted. any: class files and drafts" },
    app: { type: "string", enum: ["any", "canva", "gdrive"], description: "Only Canva designs or only Google Drive files (the student's drafts)" },
    type: { type: "string", enum: ["any", "pdf", "doc", "slides", "sheet", "image"] } } },
  find_materials: { description: "Course materials teachers posted: documents, pages and folders (titles only).", properties: {
    class: CLASS, name: { type: "string", description: "Words from the title" } } },
  get_gpa: { description: "The student's GPA from their current grades (or a grading period's the question names), and the GPA their predicted grades are on track for.", properties: { term: { type: "string", description: "A grading period the question names, in its own words: fall, spring, semester 1, Q2, last semester, whole year. Leave out for the current one." } } },
  find_turnins: { description: "What the student turned in or submitted, and when (with the files they submitted).", properties: {
    class: CLASS, files_only: { type: "boolean", description: "Only the files they submitted" }, late_only: { type: "boolean", description: "Only what was turned in late" },
    when: { type: "string", enum: ["any", "past_week", "past_month"] } } },
  find_teachers: { description: "The student's teachers: names, the classes they teach, and their school email.", properties: {
    class: CLASS, with_email: { type: "boolean", description: "Also their school email (when the question asks how to contact them)" } } },
  find_updates: { description: "Posts and announcements teachers made in the student's classes.", properties: {
    class: CLASS, when: { type: "string", enum: ["any", "today", "this_week"] } } },
  find_messages: { description: "The student's Schoology messages (newest first).", properties: {
    unread_only: { type: "boolean" }, from: { type: "string", description: "A person's name" } } },
  ls: { description: "List what is in a place, like a folder: / (everything), /classes, /classes/<class>, /classes/<class>/assignments (or files, materials, posts, teachers, grades, discussions), /calendar, /messages, /turnins, /teachers, /gpa.", properties: {
    path: { type: "string", description: "The place to list, e.g. /classes/Algebra/assignments" } } },
  open_item: { description: "Open one thing and read all of it: an assignment (its description, attachments, points, score and teacher comment, whether it was turned in), a teacher's post, a message conversation, or a class.", properties: {
    kind: { type: "string", enum: ["assignment", "post", "message", "class"] },
    name: { type: "string", description: "Words from its title (or the person, for a message)" }, class: CLASS } },
  search: { description: "Search everything the student allowed (assignment titles and descriptions, files, materials, teachers' posts, messages) for words.", properties: {
    text: { type: "string", description: "The words to look for" }, class: CLASS } },
  today: { description: "Today's date and weekday, and how many days until a date.", properties: {
    until: { type: "string", description: "A date to count to (2026-12-18, Dec 18)" } } },
  calculate: { description: "Work out math exactly: + - * / ^ %, parentheses, sqrt(), gcd(), lcm(), and factor(n) for a whole number's prime factors. Numbers only, no letters (no algebra).", properties: {
    expression: { type: "string", description: "e.g. (18+15+20)/60*100, sqrt(50), factor(360), gcd(84,126)" } } },
  letter_for: { description: "The letter grade and GPA points for a percent.", properties: { percent: { type: "number" } } },
  ask_back: { description: "Ask the student a short question back, only when the question can't be answered without knowing something (which class, which assignment).", properties: {
    question: { type: "string" } } },
  recent_grades: { description: "The newest grades the student got, most recently graded first. For: most recent grade, latest scores, what got graded, new grades.", properties: {
    class: CLASS, kind: { type: "string", enum: ["any", "test", "quiz", "homework", "project", "essay", "lab"], description: "Only this kind, when the question names one (my last quiz)" }, when: { type: "string", enum: ["today", "yesterday", "this_week", "last_week", "past_month"] }, count: { type: "number" } } },
  missing_work: { description: "Work that is missing or past due with no grade.", properties: { class: CLASS } },
  upcoming_tests: { description: "Tests and quizzes coming up, soonest first.", properties: {
    class: CLASS, when: { type: "string", enum: ["this_week", "next_week", "upcoming"] } } },
  next_due: { description: "What is due next, soonest first.", properties: { class: CLASS, count: { type: "number" } } },
  workload: { description: "How busy the coming days are: how much is due each day, busiest first. For: busiest day, how much work this week.", properties: {
    days: { type: "number", description: "How many days ahead (default 14)" } } },
  study_plan: { description: "A plan for the work due soon: what to start on which day, most urgent first.", properties: {
    class: CLASS, days: { type: "number", description: "How many days ahead (default 7)" } } },
  class_summary: { description: "Everything about one class at a glance: its grade, teacher, graded, missing and upcoming work, and what is due next.", properties: { class: ONE_CLASS } },
  class_schedule: { description: "The student's class periods and sections, in period order.", properties: {} },
  grade_breakdown: { description: "How one class's grade is made up: each grading category, its weight and the student's score in it.", properties: { class: ONE_CLASS } },
  what_it_takes: { description: "The score the student needs on their next assignment to reach a grade in a class. For: what do I need to get an A.", properties: {
    class: ONE_CLASS, target: TARGET, points: POINTS, category: CATEGORY } },
  what_if: { description: "What a class grade would become with a certain score on a new assignment. For: what if I get 80 on the test.", properties: {
    class: ONE_CLASS, score: { type: "string", description: "The score: a percent (80) or points (40/50)" }, points: POINTS, category: CATEGORY } },
  grade_trend: { description: "Whether the student's grades are going up or down lately, per class (recent scores against the whole term).", properties: { class: CLASS } },
  teacher_comments: { description: "Comments teachers left on the student's graded work, newest first.", properties: { class: CLASS } },
  predicted_grades: { description: "The grade each class is on track for, from the student's recent scores.", properties: { class: CLASS } },
  gpa_what_if: { description: "What the GPA would be if one class ended with a different letter grade.", properties: { class: ONE_CLASS, letter: { type: "string", description: "A, B+, C…" } } },
  check_turnin: { description: "Whether the student turned in one assignment, when, and with which files.", properties: {
    name: { type: "string", description: "Words from the assignment's title" }, class: CLASS } },
  find_discussions: { description: "Discussion boards in the student's classes.", properties: { class: CLASS } },
  list_tools: { description: "What Ask A.I. can do and help with, with an example question for each, and which ones need a box turned on. For: what can you do, how can you help, what can I ask.", properties: {} },
  available_permissions: { description: "Which Ask A.I. boxes the student ticked in Settings > A.I. Models (what Ask A.I. may read) and which are off. For: what can you see, what do you have access to, my permissions.", properties: {} },
};
export function toolSpecs(names: ToolName[]) {
  return names.map((n) => ({ type: "function", function: { name: n, description: SPECS[n].description, parameters: { type: "object", properties: SPECS[n].properties, required: [] } } }));
}
/** A tool's description, for matching a question to the tools that fit it. */
export const toolText = (n: ToolName) => `${n.replace(/_/g, " ")}: ${SPECS[n].description}`;
const allows = (need: Need[], perms: readonly Perm[], messages: boolean) => need.every((x) => (x === "messages" ? messages : perms.includes(x)));
/** The tools this student allowed. */
export function allowedTools(perms: readonly Perm[], messages: boolean): ToolName[] {
  return (Object.keys(TOOL_PERM) as ToolName[]).filter((n) => allows(TOOL_PERM[n], perms, messages));
}

/** The Settings > A.I. Models box each lookup needs. */
export const PERM_LABEL: Record<Perm | "messages", string> = {
  courses: "Read your courses", grades: "Read your grades", assignments: "Read your assignments", calendar: "Read your calendar", files: "Read your files and folders",
  materials: "Read your course materials", gpa: "Read your GPA and predictions", turnins: "Read your turn-ins", contacts: "Read your teachers and contacts",
  updates: "Read updates from your teachers", messages: "Read your messages", drafts: "Read your drafts",
};
export const ALL_TOOLS = Object.keys(TOOL_PERM) as ToolName[];

/** How each lookup is named in the steps. */
export const TOOL_TITLE: Record<ToolName, string> = {
  list_classes: "Listed your classes", find_assignments: "Searched your assignments", find_events: "Read your calendar", find_files: "Searched your class files",
  find_drafts: "Read your drafts", find_materials: "Searched your course materials", get_gpa: "Worked out your GPA", find_turnins: "Read what you turned in", find_teachers: "Looked up your teachers",
  find_updates: "Read your teachers' posts", find_messages: "Read your messages",
  ls: "Listed a folder", open_item: "Opened it", search: "Searched everything", today: "Checked the date", calculate: "Did the math", letter_for: "Looked up the letter grade",
  ask_back: "Asked you back", recent_grades: "Read your newest grades", missing_work: "Looked for missing work", upcoming_tests: "Looked for tests and quizzes",
  next_due: "Found what's due next", workload: "Counted your work per day", study_plan: "Made a study plan", class_summary: "Summed up the class",
  class_schedule: "Read your class periods", grade_breakdown: "Read the grade's categories", what_it_takes: "Worked out what it takes", what_if: "Worked out the what-if",
  grade_trend: "Checked your grade trend", teacher_comments: "Read your teachers' comments", predicted_grades: "Read your predicted grades",
  gpa_what_if: "Worked out the GPA what-if", check_turnin: "Checked the turn-in", find_discussions: "Listed discussions", search_calendar: "Searched your calendar",
  list_tools: "Listed what Ask A.I. can do", available_permissions: "Checked what Ask A.I. may read",
};

/** Where the boxes are (Settings > A.I. Models > Ask A.I.). Same as ask.ts ASK_SETTINGS_URL. */
const SETTINGS_URL = "https://app.averages.io/settings?section=ai&model=ask-ai";
/** What each box lets Ask A.I. read, in the student's words (Settings' Authorize list). */
const PERM_WHAT: Record<Perm | "messages", string> = {
  courses: "class names, periods, teachers and each class's grade", grades: "scores, letter grades for each grading period, category weights and teachers' comments",
  assignments: "titles, descriptions, due dates and whether you turned them in", calendar: "events and due dates on your calendar",
  files: "file and folder names, never what's inside", materials: "titles of what your teachers post", gpa: "your GPA and the grades you're on track for",
  turnins: "what you turned in, when, and the file names", contacts: "teacher names, classes and school emails", updates: "posts your teachers make",
  messages: "your Schoology conversations", drafts: "names of the Canva and Google Drive files you started from assignments",
};
/** The boxes, in Settings' order (messages has its own switch, then drafts). */
const BOXES: (Perm | "messages")[] = ["courses", "grades", "assignments", "calendar", "files", "materials", "gpa", "turnins", "contacts", "updates", "messages", "drafts"];
/** What Ask A.I. can do, in the student's words: the lookups behind each, and a question to try. */
const ABILITIES: { title: string; tools: ToolName[]; ask: string }[] = [
  { title: "Your grade in each class", tools: ["list_classes"], ask: "what's my grade in Spanish?" },
  { title: "Your newest grades and best or worst scores", tools: ["recent_grades", "find_assignments"], ask: "what got graded this week?" },
  { title: "What's due, and when", tools: ["find_assignments", "next_due"], ask: "what do I have due this week?" },
  { title: "Tests and quizzes coming up", tools: ["upcoming_tests"], ask: "any tests coming up?" },
  { title: "Missing work", tools: ["missing_work"], ask: "am I missing anything?" },
  { title: "What it takes to get a grade, and what-ifs", tools: ["what_it_takes", "what_if"], ask: "what do I need on the final to get an A?" },
  { title: "How a class's grade is calculated", tools: ["grade_breakdown"], ask: "how is my grade in Algebra calculated?" },
  { title: "Whether your grades are going up or down", tools: ["grade_trend", "predicted_grades"], ask: "are my grades going up or down?" },
  { title: "Your GPA, and GPA what-ifs", tools: ["get_gpa", "gpa_what_if"], ask: "what's my GPA?" },
  { title: "A study plan and your busiest days", tools: ["study_plan", "workload"], ask: "make me a study plan for this week" },
  { title: "Your calendar, and breaks and days off from your school's calendar", tools: ["search_calendar", "find_events"], ask: "when is winter break?" },
  { title: "All your files: class files, your Canva and Google Drive drafts, what you turned in", tools: ["find_files", "find_materials"], ask: "what are my canva files?" },
  { title: "What you turned in", tools: ["find_turnins", "check_turnin"], ask: "did I turn in the lab report?" },
  { title: "Your teachers and how to reach them", tools: ["find_teachers"], ask: "what's my English teacher's email?" },
  { title: "Teachers' posts and comments on your work", tools: ["find_updates", "teacher_comments"], ask: "any new posts from my teachers?" },
  { title: "Your Schoology messages", tools: ["find_messages"], ask: "do I have any unread messages?" },
  { title: "Your Canva and Google Drive drafts", tools: ["find_drafts"], ask: "what drafts do I have open?" },
  { title: "Search everything, and open any assignment, post or message", tools: ["search", "open_item"], ask: "what are the instructions for the Unit 3 essay?" },
  // answered by our code from src/askHelp.ts; the tool named here only marks it as needing no box
  { title: "How to use Averages: settings, turning in, connected apps", tools: ["list_tools"], ask: "how do I turn on dark mode?" },
];

export interface ToolResult {
  name: ToolName;
  args: Record<string, unknown>;
  /** The list's heading, with its count: "Assignments with attachments (9)". */
  head: string;
  items: AskRef[];
  /** How many more matched than are listed. */
  more: number;
  /** Anything else the answer needs (a GPA, a message preview), for the model. */
  facts: string[];
  /** The Schoology requests it made. */
  reads: TraceEntry[];
  /** The boxes that are off, when it was refused for them: nothing was read. */
  denied?: Need[];
  /** The answer itself, written by our code (a yes or no, a number worked out): said as it is, never by the model. */
  answer?: string;
}

/** The API's refusal for a lookup whose box is off, for the steps: which box, and where it's turned on. */
export function deniedOut(off: readonly Need[]): string {
  return `${ACCESS_DENIED} (${off.map((n) => `"${PERM_LABEL[n]}"`).join(" and ")} ${off.length === 1 ? "is" : "are"} off in Ask A.I. settings, so nothing was read)`;
}

// ---------- what a tool can read (each once per question) ----------

export interface ToolContext {
  creds: Credentials & { trace: TraceEntry[] };
  uid: string;
  perms: readonly Perm[];
  /** "Read your messages" (its own switch). */
  messages: boolean;
  /** The student's wall clock as a UTC timestamp (timeZone.ts wallClock), like Schoology's own dates. */
  now: number;
  /** The student's time zone, for times shown from a real timestamp (a turn-in's). */
  zone?: string;
  /** A Schoology read that waits out a 429 (patient() in ask.ts). */
  patient: <T>(read: () => Promise<T>) => Promise<T>;
  /** The student's Drafts list (Canva and Google Drive), from our own storage: no Schoology request. */
  drafts?: () => Promise<DraftRow[]>;
  /** The dates the student imported from their school's calendar (Calendar page), sent by the app: no Schoology request. */
  schoolDates?: () => Promise<SchoolDate[]>;
}
/** One day from the school's calendar the student imported: a day off, or a school event. One per day (a break is several). */
export interface SchoolDate { t: string; kind: "off" | "event"; date: string; desc: string }
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** The app's list (averages_calendar_dates: { id, t, kind, date, desc, file }), checked: at most 600, only well-formed days. */
export function cleanSchoolDates(raw: unknown): SchoolDate[] | null {
  if (!Array.isArray(raw)) return null;
  const out: SchoolDate[] = [];
  for (const x of raw.slice(-600)) {
    const d = x as Record<string, unknown> | null;
    if (!d || typeof d !== "object" || typeof d.date !== "string" || !DATE_RE.test(d.date) || typeof d.t !== "string") continue;
    const t = plain(d.t, 120);
    if (t) out.push({ t, kind: d.kind === "off" ? "off" : "event", date: d.date, desc: typeof d.desc === "string" ? plain(d.desc, 200) : "" });
  }
  return out;
}
/** One draft as Ask A.I. sees it: names and when, never what's in it. */
export interface DraftRow { app: "canva" | "gdrive"; name: string; from: string; section: string; assignment: string; ext: string; createdAt: number; editedAt: number }
export function reader(ctx: ToolContext) {
  const memo = new Map<string, Promise<any>>();
  const once = <T>(k: string, f: () => Promise<T>): Promise<T> => { if (!memo.has(k)) memo.set(k, ctx.patient(f)); return memo.get(k)!; };
  const may = (p: Perm) => ctx.perms.includes(p);
  return {
    sections: () => once("sections", () => getSections(ctx.uid, ctx.creds)) as Promise<Raw[]>,
    grades: () => once("grades", () => getGrades(ctx.uid, ctx.creds)) as Promise<Raw[]>,
    assignments: (sid: string) => once(`a${sid}`, () => getAssignmentsWithAttachments(sid, ctx.creds)) as Promise<Raw[]>,
    documents: (sid: string) => once(`d${sid}`, () => getDocuments(sid, ctx.creds)) as Promise<Raw[]>,
    folder: (sid: string) => once(`f${sid}`, () => getFolder(sid, "0", ctx.creds)) as Promise<Raw>,
    folderIn: (sid: string, fid: string) => once(`f${sid}/${fid}`, () => getFolder(sid, fid, ctx.creds)) as Promise<Raw>,
    categories: (sid: string) => once(`c${sid}`, () => getGradingCategories(sid, ctx.creds)) as Promise<Raw[]>,
    assignment: (sid: string, aid: string) => once(`a${sid}/${aid}`, () => getAssignment(sid, aid, ctx.creds)) as Promise<Raw>,
    discussions: (sid: string) => once(`q${sid}`, () => getDiscussions(sid, ctx.creds)) as Promise<Raw[]>,
    teachersOf: (sid: string) => once(`t${sid}`, async () => teacherRows(await getAdminEnrollments(sid, ctx.creds), ctx.uid)),
    updates: () => once("updates", () => fetchSchoologyUpdates(ctx.uid, ctx.creds, ctx.now)),
    inbox: () => once("inbox", () => getMessages("inbox", ctx.creds, 25)) as Promise<Raw[]>,
    thread: (id: string) => once(`m${id}`, () => getThread(id, ctx.creds, { keepUnread: true })),
    history: (sid: string, aid: string) => once(`h${sid}/${aid}`, () => getHistory(ctx.creds, sid, aid, ctx.uid)),
    /**
     * The grading terms, as the pages work them out (src/terms.ts): which one is on now, and the grades with each
     * teacher's copy of a term made one. Reads each grading period's name and dates (under "Read your grades").
     */
    terms() {
      return once("terms", async () => {
        const [secs, g] = await Promise.all([this.sections(), this.grades()]);
        const t = await loadTerms(g, secs, (ids) => ctx.patient(() => periodInfo(ids, ctx.creds)), ctx.now, "UTC");   // ctx.now is the student's own clock
        return { grades: t.grades, TERMS: t.TERMS, TERM: t.TERM };
      }) as Promise<{ grades: Raw[]; TERMS: Term[]; TERM: string }>;
    },
    /**
     * Classes, with their grades only when "grades" (or "gpa", for the GPA) was ticked and `withGrades` asks: the
     * current grading term's, as the pages show, or `term`'s (a term id from terms()).
     */
    async classes(withGrades = false, term = "") {
      const secs = await this.sections();
      if (!withGrades) return adaptCourses(secs, []).COURSES.slice(0, 12);
      const t = await this.terms().catch(() => null);
      if (!t) return adaptCourses(secs, await this.grades().catch(() => [])).COURSES.slice(0, 12);
      const cs = adaptCourses(secs, t.grades, { terms: t.TERMS, term: t.TERM }).COURSES.slice(0, 12);
      if (!term || term === t.TERM || !t.TERMS.length) return cs;
      // another term: its grade where it ended (the whole course keeps its projection)
      return cs.map((c: any) => { const g = c.terms?.[term]; return g ? { ...c, grade: g.grade, pct: g.pct, predicted: g.predicted, predictedPct: g.predictedPct, trend: g.trend } : { ...c, grade: "", pct: null, predicted: "", predictedPct: null }; });
    },
    may,
  };
}

/** A term's kind and number, from its name or the question's words: "Semester 1", "fall", "Q2", "2nd quarter", "MP3". */
const ORD: Record<string, string> = { first: "1", "1st": "1", one: "1", second: "2", "2nd": "2", two: "2", third: "3", "3rd": "3", three: "3", fourth: "4", "4th": "4", four: "4" };
function termTags(text: string): Set<string> {
  const t = ` ${String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `, out = new Set<string>();
  const kind = (k: string, re: RegExp) => { for (const m of t.matchAll(re)) { const n = ORD[m[1]] ?? ORD[m[2]] ?? m[1] ?? m[2]; if (n && /^\d$/.test(n)) out.add(k + n); } };
  kind("s", / (?:semester|sem|s) ?([1-4]) | ([a-z0-9]+) (?:semester|sem) /g);
  kind("q", / (?:quarter|qtr|q) ?([1-4]) | ([a-z0-9]+) quarter /g);
  kind("t", / (?:trimester|tri|t) ?([1-3]) | ([a-z0-9]+) trimester /g);
  kind("m", / (?:marking period|mp) ?([1-4]) | ([a-z0-9]+) marking period /g);
  if (/ (?:fall|autumn|otoño) /.test(t)) out.add("s1");
  if (/ (?:spring|primavera) /.test(t)) out.add("s2");
  return out;
}
/**
 * The grading term a question's words name, from the school's own terms: its kind and number ("fall" is semester 1,
 * "Q2", "2nd quarter"), else words of its name, else "last semester" (the one that ended last), else "whole year" (the
 * whole course). "" when the words name none of them; null when nothing was asked for (the current term).
 */
export function termNamed(terms: Term[], current: string, words: unknown, today: string): string | null {
  const w = String(words ?? "").trim().toLowerCase();
  const kindW = (/semester|quarter|trimester|marking period|term|grading period/.exec(w) ?? [""])[0];
  const KIND: Record<string, string> = { semester: "s", quarter: "q", trimester: "t", "marking period": "m" };
  // terms of the kind the words say ("quarter": Q1, 2nd Quarter), by their names
  const ofKind = (list: Term[]) => !KIND[kindW] ? list : list.filter((t) => [...termTags(t.title)].some((x) => x[0] === KIND[kindW]) || t.title.toLowerCase().includes(kindW));
  if (!w || /^(?:now|current|the current one|this one)$/.test(w)) return null;
  // "this semester": the one of that kind going on today (the current term, when it's that kind or none is)
  if (/^(?:this|current|the current)\b/.test(w)) { const on = ofKind(terms.filter((t) => t.id !== "final" && t.start && t.end && t.start <= today && today <= t.end)); return on.some((t) => t.id === current) || !on.length ? null : on[0].id; }
  if (/\b(?:whole|full|entire) (?:year|course|class)\b|\b(?:year|overall|course) (?:grade|final)\b|^(?:final|year|overall|whole course)$/.test(w)) return terms.some((t) => t.id === "final") ? "final" : "";
  const want = termTags(w);
  if (want.size) { const hit = terms.find((t) => [...termTags(t.title)].some((x) => want.has(x))); if (hit) return hit.id; }
  if (/\b(?:last|previous|past|prior)\b/.test(w)) {
    const last = ofKind(terms.filter((t) => t.id !== "final" && t.end && t.end < today)).sort((a, b) => b.end.localeCompare(a.end))[0];
    return last ? last.id : "";
  }
  const own = w.split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 1 && !/^(?:the|my|grade|grades|final|term|semester|quarter|period|grading|marking|in|for|of)$/.test(x));
  const byWords = own.length ? terms.find((t) => own.every((x) => t.title.toLowerCase().includes(x))) : undefined;
  return byWords ? byWords.id : want.size || own.length ? "" : null;
}

/** The classes a "class" argument means: by name words ("ap" → "AP Human Geog A"); every class when left out. */
export function classesNamed<T extends { id: string; name: string }>(all: T[], name: unknown): { list: T[]; unknown: boolean } {
  const q = String(name ?? "").toLowerCase().replace(/\b(class|course|my|the)\b/g, " ").trim();
  if (!q) return { list: all, unknown: false };
  const words = q.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 || /\d/.test(w));
  const score = (c: T) => { const n = c.name.toLowerCase(); return n.includes(q) ? 100 : words.filter((w) => n.split(/[^\p{L}\p{N}]+/u).some((x) => x === w || (w.length > 3 && x.startsWith(w)))).length; };
  const best = Math.max(0, ...all.map(score));
  // "math" is Algebra 2A, "inglés" is English 101: a subject's word, when no class is named that way
  const bySubject = best > 0 ? [] : subjectClasses(q, all.map((c) => c.name));
  const list = best > 0 ? all.filter((c) => score(c) === best) : all.filter((c) => bySubject.includes(c.name));
  return { list, unknown: !list.length };
}

export const KIND_RE: Record<string, RegExp> = {
  test: /\b(test|exam|midterm|final(?!\s+(?:draft|copy|version|paper|project|essay|presentation|submission))|assessment|examen|prueba|unit test)\b/i,
  quiz: /\b(quiz|quizzes|cuestionario|reading check)\b/i,
  homework: /\b(homework|hw|worksheet|practice|tarea|deberes)\b/i,
  project: /\b(project|proyecto|projet)\b/i,
  essay: /\b(essay|paper|frq|writing|ensayo|redacci[oó]n)\b/i,
  lab: /\b(lab|labs|laboratory|laboratorio)\b/i,
};
const FILE_EXT: Record<string, RegExp> = { pdf: /^pdf$/, slides: /^(ppt|pptx|key|gslides|odp)$/, doc: /^(doc|docx|txt|rtf|gdoc|pages|odt)$/, sheet: /^(xls|xlsx|csv|gsheet|numbers|ods)$/, image: /^(png|jpe?g|gif|webp|heic|bmp|svg)$/ };
/** Words a title search ignores ("my essay extension" is "essay extension"). */
const NAME_SKIP = new Set(["my", "the", "an", "about", "for", "of", "on", "to", "from", "with", "assignment", "due"]);
const nameHit = (title: string, words: unknown) => {
  const w = String(words ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((x) => (x.length > 1 || /\d/.test(x)) && !NAME_SKIP.has(x));
  if (!w.length) return true;
  const t = title.toLowerCase();
  return w.every((x) => t.includes(x));
};
function attachmentCount(a: Raw): number {
  const at = a?.attachments ?? {};
  const n = (v: any, k: string) => (Array.isArray(v?.[k]) ? v[k].length : v?.[k] ? 1 : 0);
  return n(at.files, "file") + n(at.links, "link") + n(at.videos, "video") + n(at.embeds, "embed");
}
/** A list's result: at most `n` listed, the rest counted. */
const result = (name: ToolName, args: Record<string, unknown>, head: string, all: AskRef[], facts: string[] = [], n = 15): Omit<ToolResult, "reads"> =>
  ({ name, args, head: `${head} (${all.length})`, items: all.slice(0, n), more: Math.max(0, all.length - n), facts });
const none = (name: ToolName, args: Record<string, unknown>, head: string, facts: string[] = []): Omit<ToolResult, "reads"> => ({ name, args, head, items: [], more: 0, facts });

// ---------- the tools ----------

/** A lookup refused because a box it needs is off (by the API, or by our own check first): nothing was read. */
export function refused(name: ToolName, args: Record<string, unknown>, off: Need[]): ToolResult {
  return { ...none(name, args, `Ask A.I. isn't allowed to read this: ${off.map((x) => `"${PERM_LABEL[x]}"`).join(" and ")} ${off.length === 1 ? "is" : "are"} off in Settings > A.I. Models, so nothing was read.`), reads: [], denied: off };
}

export async function runTool(name: ToolName, args: Record<string, unknown>, ctx: ToolContext, rd: ReturnType<typeof reader> = reader(ctx)): Promise<ToolResult> {
  const before = ctx.creds.trace.length;
  const off = (TOOL_PERM[name] ?? []).filter((x) => !allows([x], ctx.perms, ctx.messages));
  if (!TOOL_PERM[name]) return { ...none(name, args, "That tool isn't available."), reads: [] };
  // refused before Schoology is asked: the same answer every time, whatever the model wanted
  if (off.length) return refused(name, args, off);
  const r = await runToolInner(name, args, ctx, rd);
  return { ...r, reads: ctx.creds.trace.slice(before) };
}

async function runToolInner(name: ToolName, a: Record<string, unknown>, ctx: ToolContext, rd: ReturnType<typeof reader>): Promise<Omit<ToolResult, "reads">> {
  const now = ctx.now, today = now - (now % DAY);
  const showNames = rd.may("courses");
  const className = (id: string, cs: { id: string; name: string }[]) => (showNames ? cs.find((c) => c.id === id)?.name ?? "" : "");
  const pick = async (withGrades = false) => {
    const all = await rd.classes(withGrades);
    const { list, unknown } = classesNamed(all, showNames ? a.class : "");
    return { all, list, unknown };
  };
  // the grading term a grade is for: the current one, as the pages show, or the one the question names ("fall", "Q2")
  const termFor = async (): Promise<{ id: string; facts: string[]; label: string; ended?: boolean } | { err: Omit<ToolResult, "reads"> }> => {
    const t = await rd.terms().catch(() => null);
    if (!t || !t.TERMS.length) return { id: "", facts: a.term ? ["Schoology lists one grading period for these classes, so this is that grade."] : [], label: "" };
    const day = new Date(now).toISOString().slice(0, 10);
    const id = termNamed(t.TERMS, t.TERM, a.term, day);
    if (id === "") return { err: none(name, a, `No grading period matches "${plain(a.term, 40)}".`, [`The grading periods are: ${t.TERMS.map((x) => x.title).join(", ")}.`, `The current one is ${t.TERMS.find((x) => x.id === t.TERM)?.title ?? "not known"}.`]) };
    const use = id ?? t.TERM, term = t.TERMS.find((x) => x.id === use), title = term?.title ?? "", nowTitle = t.TERMS.find((x) => x.id === t.TERM)?.title ?? "";
    const ended = !!(term && term.end && term.end < day);
    return { id: use, label: title, ended, facts: title ? [use === t.TERM ? `These grades are for ${title}, the current grading period.` : use === "final" ? "These grades are for the whole course (every grading period)."
      : ended ? `These grades are for ${title}, which has ended (the current grading period is ${nowTitle}): where they ended.` : `These grades are for ${title}, which is still going (the current grading period is ${nowTitle}).`] : [] };
  };
  const unknownClass = (all: { name: string }[]) => none(name, a, `No class matches "${plain(a.class, 60)}".`, showNames ? [`The classes are: ${all.map((c) => c.name).join(", ")}.`] : []);

  if (name === "list_classes") {
    const grades = rd.may("grades");
    const tm = grades ? await termFor() : { id: "", facts: [] as string[], label: "", ended: false };
    if ("err" in tm) return tm.err;
    const every = await rd.classes(grades, tm.id);
    const want = classesNamed(every, a.class);
    if (want.unknown) return unknownClass(every);
    const cs = want.list;
    const sort = String(a.sort ?? "name");
    const graded = (c: any) => typeof c.pct === "number" && c.grade && c.grade !== "—";
    const list = [...cs].sort((x: any, y: any) => sort === "grade_lowest" ? (graded(x) ? x.pct : 1e9) - (graded(y) ? y.pct : 1e9)
      : sort === "grade_highest" ? (graded(y) ? y.pct : -1) - (graded(x) ? x.pct : -1) : 0);
    const noGrades = grades ? tm.facts : [`Grades weren't shared with Ask A.I. ("${PERM_LABEL.grades}" is off in Settings > A.I. Models), so no grade is known.`];
    // one class's grade ("what's my grade in Spanish"): said exactly, by our code
    const only1: any = cs.length === 1 && cs.length < every.length && grades ? cs[0] : null;
    const inTerm = tm.label && a.term ? (tm.id === "final" ? " for the whole course" : ` for ${tm.label}`) : "";
    const answer = only1 ? (graded(only1) ? `You ${inTerm && tm.ended ? "got" : "have"} ${/^[AEF]/.test(only1.grade) ? "an" : "a"} ${only1.grade} (${num(only1.pct)}%) in ${only1.name}${inTerm}.` : `${only1.name} has no grade${inTerm || " yet"}.`) : undefined;
    return { ...result(name, a, `${cs.length < every.length ? cs.map((c) => c.name).join(", ") : sort === "grade_lowest" ? "Your classes, lowest grade first" : sort === "grade_highest" ? "Your classes, highest grade first" : "Your classes"}${grades ? "" : " (grades not shared)"}`,
      list.map((c: any) => ({ title: c.name, href: `/course-hub?course=${enc(c.id)}${grades ? "#grades" : ""}`, kind: "class", sub: grades ? (graded(c) ? `${tm.label && a.term ? tm.label : "Current"} grade ${c.grade} (${num(c.pct)}%)` : "No grade yet") : "Class" })), noGrades, 20), ...(answer ? { answer } : {}) };
  }

  if (name === "find_assignments") {
    // a cutoff that keeps everything ("0% or higher") is no cutoff
    for (const [k, keepsAll] of [["score_at_least", (n: number) => n <= 0], ["score_above", (n: number) => n < 0], ["score_at_most", (n: number) => n >= 100], ["score_below", (n: number) => n > 100]] as const)
      if (typeof a[k] === "number" && keepsAll(a[k] as number)) delete a[k];
    const scoreArgs = ["score_below", "score_at_most", "score_above", "score_at_least"].filter((k) => typeof a[k] === "number");
    const sort = String(a.sort ?? "");
    const status = String(a.status ?? "any");
    // grades only when the question needs them (and they were allowed)
    const needScores = rd.may("grades") && (scoreArgs.length > 0 || sort === "lowest" || sort === "highest" || status === "graded" || status === "not_graded" || status === "past_due" || a.average === true);
    const { all, list, unknown } = await pick();
    if (unknown) return unknownClass(all);
    if (scoreArgs.length && !rd.may("grades")) return none(name, a, `Ask A.I. isn't allowed to read this: "${PERM_LABEL.grades}" is off in Settings > A.I. Models, so nothing was read.`);
    const grades = needScores ? await rd.grades().catch(() => null) : null;
    // every class's own assignments (GET /sections/{id}/assignments): the student's calendar (/users/{id}/events) doesn't
    // carry every assignment, so a shortcut through it missed work that was due
    const lists = await Promise.all(list.map(async (c) => ({ c, xs: await rd.assignments(c.id).catch(() => null) })));
    const failed = lists.filter((x) => !x.xs).length;
    const kind = String(a.kind ?? "any"), due = String(a.due ?? "any");
    const win = (ms?: number) => {
      if (due === "any") return true;
      if (ms === undefined) return false;
      return due === "today" ? ms >= today && ms < today + DAY : due === "tomorrow" ? ms >= today + DAY && ms < today + 2 * DAY
        : due === "this_week" ? ms >= today && ms < today + 7 * DAY : due === "next_week" ? ms >= today + 7 * DAY && ms < today + 14 * DAY
        : due === "upcoming" ? ms >= today : due === "past_week" ? ms < today && ms >= today - 7 * DAY : due === "past_month" ? ms < today && ms >= today - 30 * DAY : true;
    };
    type Row = { ref: AskRef; due?: number; pct?: number; graded: boolean; e?: number; p?: number };
    const rows: Row[] = [];
    // "homework" is what students call any assignment that isn't a test: kept aside in case none is called homework
    const notTests: Row[] = [];
    for (const { c, xs } of lists) for (const x of xs ?? []) {
      const title = plain(x?.title) || "Untitled", aid = String(x?.id ?? "");
      const dms = dueMs(x?.due);
      const sc = grades && aid ? assignmentScore(grades, c.id, aid) : null;
      const pct = sc && sc.possible > 0 ? (sc.earned / sc.possible) * 100 : undefined;
      const nAtt = attachmentCount(x);
      if (!nameHit(title, a.name)) continue;
      const kindOk = kind === "any" || KIND_RE[kind]?.test(title) || (kind === "test" && String(x?.type) === "assessment");
      const homeworkLike = kind === "homework" && !kindOk && String(x?.type) !== "assessment" && !KIND_RE.test.test(title) && !KIND_RE.quiz.test(title);
      if (!kindOk && !homeworkLike) continue;
      if (a.has_attachments === true && !nAtt) continue;
      if (!win(dms)) continue;
      if (status === "graded" && !sc) continue;
      if (status === "not_graded" && sc) continue;
      if (status === "past_due" && (sc || dms === undefined || dms >= now)) continue;
      if (typeof a.score_below === "number" && !(pct !== undefined && pct < a.score_below)) continue;
      if (typeof a.score_at_most === "number" && !(pct !== undefined && pct <= a.score_at_most)) continue;
      if (typeof a.score_above === "number" && !(pct !== undefined && pct > a.score_above)) continue;
      if (typeof a.score_at_least === "number" && !(pct !== undefined && pct >= a.score_at_least)) continue;
      const scTxt = sc ? (sc.possible > 0 ? `${num(sc.earned)}/${num(sc.possible)} (${num(pct!)}%)` : `${num(sc.earned)} points`) : "";
      (kindOk ? rows : notTests).push({
        ref: { title, href: aid ? `/course-hub?course=${enc(c.id)}&a=${enc(aid)}` : `/course-hub?course=${enc(c.id)}`, kind: "assignment",
          sub: [className(c.id, all), dms !== undefined ? `Due ${whenLabel(dms)}${dms >= today ? ` (${fromNow(dms, now)})` : ""}` : "", scTxt, nAtt ? `${nAtt} ${nAtt === 1 ? "attachment" : "attachments"}` : ""].filter(Boolean).join(" · ") || "Assignment" },
        due: dms, pct, graded: !!sc, ...(sc && sc.possible > 0 ? { e: sc.earned, p: sc.possible } : {}),
      });
    }
    // nothing is called homework: the assignments that aren't tests or quizzes are what was meant
    const asHomework = kind === "homework" && !rows.length && notTests.length > 0;
    if (asHomework) rows.push(...notTests);
    // with no order asked and no date window: what's coming up first (soonest), then what's past (newest first), so
    // "what assignments do I have" starts with tomorrow's, not with the one due furthest away
    const by = sort || (scoreArgs.some((k) => k === "score_above" || k === "score_at_least") ? "highest" : scoreArgs.length ? "lowest" : due.startsWith("past") ? "latest" : due === "any" ? "coming" : "soonest");
    const key = (r: Row) => by === "lowest" ? r.pct ?? 1e9 : by === "highest" ? -(r.pct ?? -1e9) : by === "soonest" ? r.due ?? 9e15 : -(r.due ?? -9e15);
    const comingKey = (r: Row) => r.due === undefined ? 3e16 : r.due >= today ? r.due : 2e16 - r.due;
    rows.sort((x, y) => by === "coming" ? comingKey(x) - comingKey(y) : key(x) - key(y));
    // the heading says exactly what was asked
    const what = kind === "any" || asHomework ? "Assignments" : { test: "Tests", quiz: "Quizzes", homework: "Homework", project: "Projects", essay: "Essays", lab: "Labs" }[kind] ?? "Assignments";
    const bits = [
      a.name ? `matching "${plain(a.name, 40)}"` : "",
      list.length < all.length && showNames ? `in ${list.map((c) => c.name).join(", ")}` : "",
      a.has_attachments === true ? "with attachments" : "",
      status === "graded" ? "that are graded" : status === "not_graded" ? "not graded yet" : status === "past_due" ? "past due with no grade" : "",
      { today: "due today", tomorrow: "due tomorrow", this_week: "due in the next 7 days", next_week: "due in 7 to 14 days", upcoming: "due from today on", past_week: "due in the last 7 days", past_month: "due in the last 30 days" }[due] ?? "",
      typeof a.score_below === "number" ? `scored below ${a.score_below}%` : "", typeof a.score_at_most === "number" ? `scored ${a.score_at_most}% or lower` : "",
      typeof a.score_above === "number" ? `scored above ${a.score_above}%` : "", typeof a.score_at_least === "number" ? `scored ${a.score_at_least}% or higher` : "",
    ].filter(Boolean);
    const order = { lowest: "lowest score first", highest: "highest score first", soonest: "soonest due first", latest: "latest due first", coming: "coming up first, then past" }[by];
    const facts = failed ? [`${failed} ${failed === 1 ? "class" : "classes"} couldn't be read.`] : [];
    if (asHomework) facts.push("None is called homework, so these are the assignments that aren't tests or quizzes.");
    // one class: its current grade too, so "how am I doing in Spanish" has the real number
    if (list.length === 1 && list.length < all.length && showNames && rd.may("grades")) {
      const g = (await rd.classes(true).catch(() => [])).find((c) => c.id === list[0].id) as any;
      if (g?.grade && g.grade !== "—") facts.push(`${g.name}'s current grade: ${g.grade}${typeof g.pct === "number" ? ` (${num(g.pct)}%)` : ""}.`);
    }
    // "what's my average on the quizzes": every graded one counts, a 0 too
    const scored = rows.filter((r) => r.pct !== undefined && r.p);
    if (a.average === true && scored.length) {
      const mean = scored.reduce((t, r) => t + r.pct!, 0) / scored.length, E = scored.reduce((t, r) => t + r.e!, 0), P = scored.reduce((t, r) => t + r.p!, 0);
      facts.push(`Average of these ${scored.length} scores: ${num(Math.round(mean * 100) / 100)}% (each counted the same); ${num(E)}/${num(P)} points in all (${num(Math.round((E / P) * 10000) / 100)}%).`);
    }
    if (!rows.length) return none(name, a, `No ${what.toLowerCase()} ${bits.join(", ")}`.trim().replace(/\s+$/, "") + ".", facts);
    return result(name, a, `${what} ${bits.join(", ")}${order ? `, ${order}` : ""}`.replace(/\s+,/g, ","), rows.map((r) => r.ref), facts);
  }

  if (name === "find_events") {
    const { all, list, unknown } = await pick();
    if (unknown) return unknownClass(all);
    const when = String(a.when ?? "this_week");
    const span = { today: [0, 1], tomorrow: [1, 2], this_week: [0, 7], next_week: [7, 14], this_month: [0, 31] }[when] ?? [0, 7];
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const range = { start: iso(today + span[0] * DAY), end: iso(today + (span[1] - 1) * DAY) };
    const one = list.length === 1 && list.length < all.length ? list[0].id : null;
    const { EVENTS } = await ctx.patient(() => fetchSchoologyEvents(ctx.uid, ctx.creds, range, one));
    const mine = new Set(list.map((c) => c.id));
    const ev = EVENTS.filter((e) => !one && list.length === all.length ? true : mine.has(e.source)).sort((x, y) => (x.date + (x.time ?? "")).localeCompare(y.date + (y.time ?? "")));
    const label = { today: "today", tomorrow: "tomorrow", this_week: "in the next 7 days", next_week: "in 7 to 14 days", this_month: "in the next month" }[when] ?? "";
    if (!ev.length) return none(name, a, `Nothing on your calendar ${label}.`);
    return result(name, a, `On your calendar ${label}`, ev.map((e) => ({
      title: e.title, kind: e.assignmentId ? "assignment" : "class",
      href: e.assignmentId && /^\d+$/.test(e.source) ? `/course-hub?course=${enc(e.source)}&a=${enc(e.assignmentId)}` : /^\d+$/.test(e.source) ? `/calendar?course=${enc(e.source)}` : "/calendar",
      sub: [dayLabel(Date.parse(e.date + "T00:00:00Z")), e.allDay ? "" : e.time ?? "", className(e.source, all)].filter(Boolean).join(" · "),
    })));
  }

  if (name === "search_calendar") {
    const when = String(a.when ?? "upcoming"), type = String(a.type ?? "any"), source = String(a.source ?? "any");
    const SPAN: Record<string, [number, number]> = { today: [0, 1], tomorrow: [1, 2], this_week: [0, 7], next_week: [7, 14], this_month: [0, 31], next_month: [31, 62], upcoming: [0, 183], past_month: [-30, 1], any: [-30, 365] };
    const [s0, s1] = SPAN[when] ?? SPAN.upcoming;
    // one day asked about ("is there school on Dec 25", "on monday"): only that day
    const wd = String(a.date ?? "").trim().toLowerCase().slice(0, 3), wdi = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(wd);
    const oneDay = a.date ? (wdi >= 0 ? today + ((wdi - new Date(today).getUTCDay() + 7) % 7) * DAY : parseDay(a.date, now)) : null;
    const from = oneDay ?? today + s0 * DAY, to = oneDay !== null ? oneDay + DAY : today + s1 * DAY; // [from, to)
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const words = plain(a.text, 60).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !["the", "and", "of", "my", "is", "day", "days"].includes(w));
    const hit = (t: string) => !words.length || words.every((w) => t.toLowerCase().includes(w) || (w.length > 4 && t.toLowerCase().includes(w.slice(0, -1))));
    const TESTY = /\b(tests?|exams?|quiz(zes)?|midterms?|finals?|assessments?)\b/i;
    const rows: { ms: number; ref: AskRef }[] = [];
    const facts: string[] = [];
    const away = (ms: number) => { const n = Math.round((ms - today) / DAY); return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 0 ? `in ${n} days` : `${-n} days ago`; };
    const classAsked = String(a.class ?? "").trim() !== "";
    // the school calendar the student imported: no Schoology read. Days in a row with the same name are one entry
    // ("Winter Recess", Dec 21 to Jan 1, weekends skipped)
    if (source !== "schoology" && type !== "assignment" && type !== "test" && !classAsked) {
      const dates = ctx.schoolDates ? await ctx.schoolDates().catch(() => null) : null;
      if (!dates || !dates.length) facts.push("No school calendar has been imported. The student can add their school's calendar on the Calendar page (Import), then ask again about breaks and days off.");
      else {
        const runs: { t: string; kind: "off" | "event"; desc: string; days: string[] }[] = [];
        for (const d of [...dates].sort((x, y) => x.date.localeCompare(y.date) || x.t.localeCompare(y.t))) {
          const r = runs.find((x) => x.t.toLowerCase() === d.t.toLowerCase() && x.kind === d.kind && Date.parse(d.date) - Date.parse(x.days[x.days.length - 1]) <= 4 * DAY);
          if (r) { if (!r.days.includes(d.date)) r.days.push(d.date); } else runs.push({ t: d.t, kind: d.kind, desc: d.desc, days: [d.date] });
        }
        for (const r of runs) {
          const k = r.kind === "off" ? "day_off" : "event";
          if (type !== "any" && type !== k) continue;
          const first = Date.parse(r.days[0] + "T00:00:00Z"), last = Date.parse(r.days[r.days.length - 1] + "T00:00:00Z");
          if (last < from || first >= to || !hit(r.t)) continue;
          const span = r.days.length > 1 ? `${dayLabel(first)} to ${dayLabel(last)} · ${r.days.length} school days` : `${WD[new Date(first).getUTCDay()]}, ${dayLabel(first)}`;
          const now_ = first <= today && today <= last ? "going on now" : away(first);
          rows.push({ ms: first, ref: { title: r.t, kind: "event", href: "/calendar", sub: [span, r.kind === "off" ? "No school" : "School event", now_, "School calendar"].join(" · ") } });
        }
      }
    }
    // Schoology's calendar: class and club events, due dates, tests (nothing to read for days off)
    if (source !== "school_calendar" && type !== "day_off") {
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const one = list.length === 1 && list.length < all.length ? list[0].id : null;
      const range = { start: iso(Math.max(from, today - 30 * DAY)), end: iso(to - DAY) };
      const got = await ctx.patient(() => fetchSchoologyEvents(ctx.uid, ctx.creds, range, one)).catch((e) => {
        // only Schoology's was asked for (or the API refused it): that's the answer's failure, not a gap in it
        if (source === "schoology" || (e as { status?: number })?.status === 403) throw e;
        facts.push("Schoology's calendar couldn't be read just now, so only the school calendar's dates are listed.");
        return { EVENTS: [] };
      });
      const mine = new Set(list.map((c) => c.id));
      for (const e of got.EVENTS) {
        if (!(list.length === all.length && !one) && !mine.has(e.source)) continue;
        const k = e.type === "assessment" || TESTY.test(e.title) ? "test" : e.type === "teacher" ? "event" : "assignment";
        if (type !== "any" && type !== k && !(type === "test" && k === "event" && TESTY.test(e.title))) continue;
        const ms = Date.parse(e.date + "T00:00:00Z");
        if (ms < from || ms >= to || !hit(e.title)) continue;
        rows.push({ ms: ms + (e.allDay ? 0 : 1), ref: {
          title: e.title, kind: e.assignmentId ? "assignment" : "event",
          href: e.assignmentId && /^\d+$/.test(e.source) ? `/course-hub?course=${enc(e.source)}&a=${enc(e.assignmentId)}` : /^\d+$/.test(e.source) ? `/calendar?course=${enc(e.source)}` : "/calendar",
          sub: [`${WD[new Date(ms).getUTCDay()]}, ${dayLabel(ms)}`, e.allDay ? "" : e.time ?? "", { test: "Test", event: "Event", assignment: "Due" }[k], away(ms), className(e.source, all)].filter(Boolean).join(" · "),
        } });
      }
    }
    rows.sort((x, y) => (when === "past_month" ? y.ms - x.ms : x.ms - y.ms));
    const label = { today: "today", tomorrow: "tomorrow", this_week: "in the next 7 days", next_week: "in 7 to 14 days", this_month: "in the next month", next_month: "next month", upcoming: "coming up", past_month: "in the last 30 days", any: "" }[when] ?? "";
    const what = { day_off: "Days off", event: "Events", assignment: "Due dates", test: "Tests" }[type] ?? "On your calendar";
    const head = [what, a.text ? `matching "${plain(a.text, 40)}"` : "", source === "school_calendar" ? "from your school's calendar" : source === "schoology" ? "on Schoology" : "", oneDay !== null ? `on ${WD[new Date(oneDay).getUTCDay()]}, ${dayLabel(oneDay)}` : label].filter(Boolean).join(" ");
    if (a.date && oneDay === null) facts.push(`"${plain(a.date, 40)}" isn't a date I can read.`);
    // "is there school on Dec 25": a weekday with no day off on the school calendar is a school day; a weekend isn't
    if (oneDay !== null && type !== "assignment" && type !== "test" && source !== "schoology" && ctx.schoolDates && !facts.some((f) => f.startsWith("No school calendar"))) {
      const offThen = rows.some((r) => r.ref.sub.includes("No school"));
      const dow = new Date(oneDay).getUTCDay();
      facts.push(offThen ? `No school on ${WD[dow]}, ${dayLabel(oneDay)}: it's a day off on the school calendar.` : dow === 0 || dow === 6 ? `${WD[dow]}, ${dayLabel(oneDay)} is a weekend.` : `${WD[dow]}, ${dayLabel(oneDay)} isn't a day off on the school calendar, so it's a school day.`);
    }
    if (!rows.length) return none(name, a, `Nothing found: ${head.charAt(0).toLowerCase()}${head.slice(1)}.`, facts);
    return result(name, a, `${head}, soonest first`.replace("soonest first", when === "past_month" ? "newest first" : "soonest first"), rows.map((r) => r.ref), facts);
  }

  if (name === "find_files") {
    const { all, list, unknown } = await pick();
    if (unknown) return unknownClass(all);
    const app = String(a.app ?? "any"), from = app !== "any" ? "drafts" : String(a.from ?? "any");
    const re = a.type && a.type !== "any" ? FILE_EXT[String(a.type)] : null;
    const rows: { at: number; ref: AskRef }[] = [], facts: string[] = [], where: string[] = [];
    const inList = (sid: string) => list.length === all.length || list.some((c) => c.id === sid);
    // files teachers posted
    if (from === "any" || from === "class") {
      where.push("class files");
      const bySection: Record<string, { documents: Raw[] | null; assignments: Raw[] | null }> = {};
      await Promise.all(list.map(async (c) => {
        const [documents, assignments] = await Promise.all([rd.documents(c.id).catch(() => null), rd.assignments(c.id).catch(() => null)]);
        bySection[c.id] = { documents, assignments };
      }));
      for (const f of adaptCourseFiles(bySection).files) if ((nameHit(f.name, a.name) || nameHit(f.parentTitle ?? "", a.name)) && (!re || re.test(f.ext.toLowerCase()))) rows.push({ at: f.at, ref: { title: f.name, kind: "file" as any, type: f.ext || f.name, href: `/course-hub?course=${enc(f.course)}#materials/x${enc(f.id)}`,
        sub: [className(f.course, all), f.parentTitle ? `on ${f.parentTitle}` : "", "Class file", f.at ? dayLabel(f.at) : ""].filter(Boolean).join(" · ") } });
    }
    // the student's own Canva designs and Google Drive files (Drafts): our own storage, no Schoology request
    if (from === "any" || from === "drafts") {
      if (!rd.may("drafts")) { if (from === "drafts") facts.push(`Drafts weren't shared with Ask A.I. ("${PERM_LABEL.drafts}" is off in Settings > A.I. Models), so Canva and Google Drive files can't be listed.`); }
      else {
        where.push(app === "canva" ? "Canva designs" : app === "gdrive" ? "Google Drive files" : "Canva and Google Drive drafts");
        const ds = ctx.drafts ? await ctx.drafts().catch(() => null) : [];
        if (ds === null) facts.push("Your Canva and Google Drive drafts couldn't be read just now.");
        const DK: Record<string, [string, string]> = { docx: ["Google Doc", "doc"], doc: ["Google Doc", "doc"], pptx: ["Google Slides", "slides"], ppt: ["Google Slides", "slides"], xlsx: ["Google Sheet", "sheet"], xls: ["Google Sheet", "sheet"] };
        for (const d of ds ?? []) {
          if ((app !== "any" && d.app !== app) || !(nameHit(d.name, a.name) || nameHit(d.from ?? "", a.name)) || !inList(d.section)) continue;
          const [kind, t] = d.app === "canva" ? ["Canva design", "image"] : DK[d.ext] ?? ["Google Drive file", ""];
          if (a.type && a.type !== "any" && a.type !== t) continue;
          rows.push({ at: d.editedAt || d.createdAt, ref: { title: d.name, kind: "file" as any, type: d.app === "canva" ? "canva" : d.ext, href: `/course-hub?course=${enc(d.section)}&a=${enc(d.assignment)}`,
            sub: [kind, className(d.section, all), d.editedAt ? `edited ${dayLabel(d.editedAt)}` : ""].filter(Boolean).join(" · ") } });
        }
      }
    }
    // files the student turned in: only when asked for (each assignment's history is its own Schoology read)
    if (from === "turned_in") {
      if (!rd.may("turnins")) facts.push(`Turn-ins weren't shared with Ask A.I. ("${PERM_LABEL.turnins}" is off in Settings > A.I. Models).`);
      else {
        where.push("files you turned in");
        const t = await runToolInner("find_turnins", { class: a.class, files_only: true }, ctx, rd);
        facts.push(...t.facts);
        for (const r of t.items) if (nameHit(r.title, a.name) && (!re || re.test((r.title.split(".").pop() ?? "").toLowerCase()))) rows.push({ at: 0, ref: r });
      }
    } else if (from === "any" && rd.may("turnins")) facts.push("Files the student turned in aren't in this list (find_files with from=turned_in lists them).");
    rows.sort((x, y) => y.at - x.at);
    const head = `${from === "turned_in" ? "Files you turned in" : app === "canva" ? "Your Canva designs" : app === "gdrive" ? "Your Google Drive files" : from === "drafts" ? "Your Canva and Google Drive files" : from === "class" ? "Class files" : "Your files"}${a.type && a.type !== "any" ? ` (${String(a.type).toUpperCase()})` : ""}${a.name ? ` matching "${plain(a.name, 40)}"` : ""}${list.length < all.length && showNames ? ` in ${list.map((c) => c.name).join(", ")}` : ""}`;
    if (!rows.length) return none(name, a, `No files found (searched ${where.join(" and ") || "nothing"})${a.name ? ` matching "${plain(a.name, 40)}"` : ""}.`, facts);
    return result(name, a, `${head}, newest first`, rows.map((r) => r.ref), [`Searched ${where.join(" and ")}.`, ...facts]);
  }

  if (name === "find_materials") {
    const { all, list, unknown } = await pick();
    if (unknown) return unknownClass(all);
    // each class's materials in its own list, so they come out in class order whichever is read first
    const byClass: AskRef[][] = list.map(() => []);
    const LABEL: Record<string, string> = { document: "Document", assignment: "Assignment", page: "Page", link: "Link", discussion: "Discussion", file: "File", folder: "Folder" };
    // inside the folders too, a few levels down: up to this many folders opened in all (more when one class is asked about)
    let room = list.length === 1 ? MATERIAL_FOLDERS_ONE : MATERIAL_FOLDERS_ALL;
    let unopened = 0;
    await Promise.all(list.map(async (c, ci) => {
      const seen = new Set<string>(), out = byClass[ci];
      const add = (title: unknown, kind: string, where: string, type = "") => {
        const t = plain(title);
        if (!t || seen.has(`${kind}|${t.toLowerCase()}`)) return;
        seen.add(`${kind}|${t.toLowerCase()}`);
        if (nameHit(t, a.name) || (where && nameHit(where, a.name))) out.push({ title: t, kind: "material" as any, type: type || ICON_TYPE[kind] || "", href: `/course-hub?course=${enc(c.id)}#materials`,
          sub: [className(c.id, all), LABEL[kind] ?? "Item", where ? `in ${where}` : ""].filter(Boolean).join(" · ") });
      };
      const queue: { id: string; path: string; depth: number }[] = [];
      const visit = (payload: unknown, path: string, depth: number) => {
        for (const f of parseFolder(payload).folders) { add(f.title, "folder", path); if (depth < 3) queue.push({ id: f.id, path: path ? `${path} / ${f.title}` : f.title, depth: depth + 1 }); }
        for (const [key, title] of Object.entries(folderItemTitles(payload))) add(title, key.split(":")[0], path, key.startsWith("document:") ? docType.get(key.slice(9)) : "");
      };
      const [docs, root] = await Promise.all([rd.documents(c.id).catch(() => []), rd.folder(c.id).catch(() => null)]);
      // a document's type is its first file's (a PDF, a Word file), or a link
      const docType = new Map<string, string>((docs ?? []).map((d: any) => [String(d?.id ?? ""), typeOfDoc(d)]));
      if (root) visit(root, "", 0);
      while (queue.length) {
        if (room <= 0) { unopened += queue.length; break; }
        room--;
        const f = queue.shift()!;
        const inside = await rd.folderIn(c.id, f.id).catch(() => null);
        if (inside) visit(inside, f.path, f.depth);
      }
      // the class's documents that no opened folder had
      for (const d of docs ?? []) add(d?.title, "document", "", typeOfDoc(d));
    }));
    const out = byClass.flat();
    if (!out.length) return none(name, a, `No course materials${a.name ? ` matching "${plain(a.name, 40)}"` : ""} found.`);
    return result(name, a, `Course materials${a.name ? ` matching "${plain(a.name, 40)}"` : ""}${list.length < all.length && showNames ? ` in ${list.map((c) => c.name).join(", ")}` : ""}`, out,
      unopened ? [`${unopened} more ${unopened === 1 ? "folder wasn't" : "folders weren't"} opened; ask about one class to see inside them.`] : [], 20);
  }

  if (name === "get_gpa") {
    // "Read your GPA and predictions": the GPA (and each class's letter, with "courses") from the grades
    const tm = await termFor();
    if ("err" in tm) return tm.err;
    const cs = await rd.classes(true, tm.id);
    const graded = cs.filter((c: any) => c.grade && Object.prototype.hasOwnProperty.call(GPA_SCALE, c.grade));
    if (!graded.length) return none(name, a, "No class has a letter grade yet, so there's no GPA.");
    const gpa = Math.round((graded.reduce((s: number, c: any) => s + GPA_SCALE[c.grade], 0) / graded.length) * 100) / 100;
    const projected = computeProjectedGPA(cs.filter((c: any) => c.predicted).map((c: any) => ({ predicted: c.predicted })));
    const facts = [`Estimated GPA: ${gpa.toFixed(2)} (unweighted 4.0 scale, from ${graded.length} graded ${graded.length === 1 ? "class" : "classes"}).`, ...(projected ? [`Projected GPA from predicted grades: ${projected.toFixed(2)}.`] : []), ...tm.facts];
    const answer = `Your ${tm.label && a.term ? (tm.id === "final" ? "whole-course " : tm.label + " ") : ""}GPA is ${gpa.toFixed(2)} (unweighted 4.0 scale, from ${graded.length} graded ${graded.length === 1 ? "class" : "classes"})${projected ? `, and your predicted grades put it at ${projected.toFixed(2)}` : ""}.`;
    if (!showNames) return { ...none(name, a, `Estimated GPA ${gpa.toFixed(2)}${projected ? ` · projected ${projected.toFixed(2)}` : ""}`, facts), answer };
    return { answer, ...result(name, a, `Estimated GPA ${gpa.toFixed(2)}${projected ? ` (projected ${projected.toFixed(2)})` : ""} · graded classes`, graded.map((c: any) => ({
      title: c.name, kind: "class", href: `/course-hub?course=${enc(c.id)}`, sub: `${c.grade} = ${GPA_SCALE[c.grade].toFixed(1)}${c.predicted && c.predicted !== "—" ? ` · on track for ${c.predicted}` : ""}` })), facts, 20) };
  }

  if (name === "find_turnins") {
    const { all, list, unknown } = await pick();
    if (unknown) return unknownClass(all);
    const bySection: Record<string, Raw[] | null> = {};
    await Promise.all(list.map(async (c) => { bySection[c.id] = await rd.assignments(c.id).catch(() => null); }));
    // the assignments that take a turn-in, newest first; at most 25 histories read
    const dueOf = new Map<string, number>();
    for (const xs of Object.values(bySection)) for (const x of xs ?? []) { const d = dueMs(x?.due); if (d !== undefined) dueOf.set(String(x?.id), d); }
    const since0 = a.when === "past_week" ? now - 7 * DAY : a.when === "past_month" ? now - 30 * DAY : 0;
    // work due more than two weeks before the window can't have been turned in during it (late work aside): not read
    const all25 = turnInAssignments(bySection, ctx.now).filter((t) => !since0 || (dueOf.get(t.id) ?? now) >= since0 - 14 * DAY);
    const room = Math.max(0, Math.min(25, SCHOOLOGY_BUDGET - ctx.creds.trace.length));
    const cand = all25.slice(0, room);
    const since = a.when === "past_week" ? now - 7 * DAY : a.when === "past_month" ? now - 30 * DAY : 0;
    const turned: { ref: AskRef; at: number }[] = [];
    const files: SubmittedFile[] = [];
    let unread = 0;
    for (let i = 0; i < cand.length; i += 5) await Promise.all(cand.slice(i, i + 5).map(async (t) => {
      try {
        const h = await ctx.patient(() => getHistory(ctx.creds, t.course, t.id, ctx.uid));
        const newest = adaptHistory(h, ctx.uid, ctx.zone ?? "UTC").find((r) => !r.draft);
        if (!newest || newest.created < since || (a.late_only === true && !newest.late)) return;
        files.push(...submittedFiles(h, ctx.uid, t).filter((f) => f.at >= since));
        turned.push({ at: newest.created, ref: { title: t.title || "Untitled", kind: "assignment", href: `/course-hub?course=${enc(t.course)}&a=${enc(t.id)}`,
          sub: [className(t.course, all), newest.created ? `Turned in ${dayLabel(newest.created)}` : "Turned in", newest.late ? "late" : "", newest.files.length ? `${newest.files.length} ${newest.files.length === 1 ? "file" : "files"}` : ""].filter(Boolean).join(" · ") } });
      } catch (e) { if ((e as { status?: number })?.status !== 404) unread++; }
    }));
    const facts = [
      ...(unread ? [`${unread} turn-in ${unread === 1 ? "history" : "histories"} couldn't be read.`] : []),
      ...(all25.length > cand.length ? [`Only the newest ${cand.length} of ${all25.length} assignments were checked (to stay within Schoology's request limit).`] : []),
    ];
    if (a.files_only === true) {
      files.sort((x, y) => y.at - x.at);
      if (!files.length) return none(name, a, "No files turned in.", facts);
      return result(name, a, "Files you turned in, newest first", files.map((f) => ({ title: f.name, kind: "file" as any, href: `/course-hub?course=${enc(f.course)}&a=${enc(f.assignment)}`,
        sub: [`on ${f.assignmentTitle || "an assignment"}`, className(f.course, all), f.at ? `Turned in ${dayLabel(f.at)}` : "", f.late ? "late" : ""].filter(Boolean).join(" · ") })), facts);
    }
    turned.sort((x, y) => y.at - x.at);
    if (!turned.length) return none(name, a, a.late_only === true ? "Nothing turned in late." : "Nothing turned in.", facts);
    return result(name, a, a.late_only === true ? "What you turned in late, newest first" : "What you turned in, newest first", turned.map((t) => t.ref), facts);
  }

  if (name === "find_teachers") {
    // the teachers' emails are one more request each: only when the question wants them
    const people = await ctx.patient(() => fetchSchoologyPeople(ctx.uid, ctx.creds, { emails: a.with_email === true, photos: false }));
    const cs = showNames ? await rd.classes(false) : [];
    const want = showNames && a.class ? classesNamed(cs, a.class) : null;
    if (want?.unknown) return unknownClass(cs);
    const ids = want ? new Set(want.list.map((c) => c.id)) : null;
    const list = people.CONTACTS.filter((p) => !ids || p.courses.some((c) => ids.has(c)));
    if (!list.length) return none(name, a, "No teachers found.");
    return result(name, a, "Your teachers", list.map((p) => ({ title: p.name, kind: "person" as any, href: `/contacts?person=${enc(p.id)}`,
      sub: [p.role, p.courses.map((c) => className(c, cs)).filter(Boolean).join(", "), p.email].filter(Boolean).join(" · ") })));
  }

  if (name === "find_updates") {
    const { all, list, unknown } = await pick();
    if (unknown) return unknownClass(all);
    const { COURSE_UPDATES } = await ctx.patient(() => fetchSchoologyUpdates(ctx.uid, ctx.creds, now));
    const ids = new Set(list.map((c) => c.id));
    const since = a.when === "today" ? today : a.when === "this_week" ? now - 7 * DAY : 0;
    const ups = COURSE_UPDATES.filter((u) => ids.has(u.courseId) && u.at >= since);
    if (!ups.length) return none(name, a, "No posts from your teachers.");
    return result(name, a, "Posts from your teachers, newest first", ups.map((u) => ({ title: u.body.length > 90 ? u.body.slice(0, 88) + "…" : u.body, kind: "post" as any,
      href: `/course-hub?course=${enc(u.courseId)}&update=${enc(u.id)}#updates`, sub: [u.from, className(u.courseId, all), u.when].filter(Boolean).join(" · ") })),
      ups.slice(0, 8).map((u) => `Post by ${u.from} (${u.when}): ${u.body}`));
  }

  if (name === "find_messages") {
    const raw = await ctx.patient(() => getMessages("inbox", ctx.creds, 25));
    const who = String(a.from ?? "").toLowerCase();
    const all = (adaptMessages(raw as Raw[]) as Raw[]).filter((m) => !a.unread_only || m.unread);
    let ms = all.filter((m) => !who || String(m.from).toLowerCase().includes(who));
    // the inbox here gives no sender names ("Teacher" for each), so a name can't rule a message out: all of them, and
    // a fact saying who sent which isn't known
    const unnamed = !!who && !ms.length && all.length > 0 && all.every((m) => String(m.from) === "Teacher");
    if (unnamed) ms = all;
    if (!ms.length) return none(name, a, a.unread_only ? "No unread messages." : "No messages found.");
    // (said by our code: the model, told this as a fact, still named the teacher as the sender of every message)
    const who1 = String(a.from).replace(/^\p{L}/u, (c) => c.toUpperCase());
    const said = unnamed ? { answer: `Your inbox doesn't show who sent each message, so I can't tell which are from ${who1}. Here ${ms.length === 1 ? "is your 1 message" : `are all ${ms.length} of your messages`}.` } : {};
    return { ...said, ...result(name, a, a.unread_only ? "Unread messages" : "Your messages, newest first", ms.map((m) => ({ title: m.subject || m.preview || "(No subject)", kind: "message" as any,
      href: `/messages?thread=${enc(m.id)}`, sub: [m.from, m.time, m.unread ? "unread" : ""].filter(Boolean).join(" · ") })),
      [...(unnamed ? [`The inbox doesn't say who sent each message, so these are all your messages, not only ones from ${String(a.from)}. Don't say who sent any of them.`] : []),
        ...ms.slice(0, 8).map((m) => `Message from ${m.from} (${m.time}): ${m.subject ? m.subject + " — " : ""}${m.preview}`)]) };
  }
  return runMore(name, a, ctx, rd);
}

/** Where a read went, as the steps name it: `/schoology/sections/9/assignments?limit=200`. */
const readTarget = (path: string) => path.replace(/^\/v1(?=\/)/, "/schoology");
const STATUS: Record<number, string> = { 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 429: "Too Many Requests" };
/**
 * The requests for the steps: each as the command that was sent, in order, with a wait (`$ sleep 1.2`) right after the
 * read Schoology refused (its retry is the next entry). Only the ones that didn't work say anything in the output.
 */
export function traceLines(reads: TraceEntry[]): { run: string[]; out: string[] } {
  return {
    run: reads.flatMap((r) => [r.line ?? readCmd(r.path), ...(r.waitedMs ? [`$ sleep ${Math.round(r.waitedMs / 100) / 10}`] : [])]),
    out: reads.filter((r) => r.status !== 200).map((r) => `${readTarget(r.path)}: ${r.denied ? `${ACCESS_DENIED} (outside this question's pass, so nothing was read)`
      : r.status ? `${r.status} ${STATUS[r.status] ?? "error"}` : "no answer"}${r.waitedMs ? ` (waited ${Math.round(r.waitedMs / 100) / 10} s)` : ""}`),
  };
}

// ---------- the calendar as a quick list of what's due ----------


// ---------- grade math (our code, never the model's) ----------

const LETTER_MIN: Record<string, number> = { "A+": 97, A: 93, "A-": 90, "B+": 87, B: 83, "B-": 80, "C+": 77, C: 73, "C-": 70, "D+": 67, D: 63, "D-": 60, F: 0 };
/** "B+" → 87, "90" / 90 / "90%" → 90. */
function targetPct(v: unknown): number | null {
  const s = String(v ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (Object.prototype.hasOwnProperty.call(LETTER_MIN, s)) return LETTER_MIN[s];
  const n = parseFloat(s.replace("%", ""));
  return Number.isFinite(n) && n > 0 && n <= 120 ? n : null;
}
type GCat = { id: string; name: string; weight: number; e: number; p: number; n: number; /** every score counts the same: e and p are then counted in scores, not points */ each?: boolean; };
type GRow = { id: string; title: string; e: number; p: number; at: number; cat: string; comment: string; missing: boolean };
/** One class's scores by grading category, and the grade our code works out from them. */
async function gradebookOf(sid: string, rd: ReturnType<typeof reader>) {
  const [grades, cats0, xs] = await Promise.all([rd.grades(), rd.categories(sid).catch(() => null), rd.may("assignments") ? rd.assignments(sid).catch(() => []) : Promise.resolve([] as Raw[])]);
  const entry = grades.find((g) => String(g?.section_id ?? g?.id ?? "") === sid);
  const titles = new Map<string, Raw>();
  for (const x of xs ?? []) { titles.set(String(x?.id), x); if (x?.grade_item_id) titles.set(String(x.grade_item_id), x); }
  const rows: GRow[] = [];
  for (const r of gradeRows(entry)) {
    const sc = scoreOf(r);
    const x = titles.get(String(r?.assignment_id ?? ""));
    const comment = String(r?.comment_status ?? "1") !== "0" ? plain(r?.comment, 300) : "";
    const missing = Number(r?.exception) === 3;
    if (!sc && !missing && !comment) continue;
    rows.push({ id: String(r?.assignment_id ?? ""), title: plain(x?.title) || "Graded work", e: sc?.earned ?? 0, p: sc?.possible ?? 0, at: (Number(r?.timestamp) || 0) * 1000,
      cat: String(r?.category_id ?? x?.grading_category ?? ""), comment, missing });
  }
  // the category weights: from the class's categories, or the grades answer's own list when only that one has weights
  const fromEntry = (Array.isArray(entry?.grading_category) ? entry.grading_category : entry?.grading_category ? [entry.grading_category] : []) as Raw[];
  const hasWeights = (xs: Raw[] | null) => !!xs && xs.some((c) => Number(c?.weight) > 0);
  const list = (hasWeights(cats0) ? cats0 : hasWeights(fromEntry) ? fromEntry : cats0 && cats0.length ? cats0 : fromEntry) as Raw[];
  let cats: GCat[] = list.map((c) => ({ id: String(c?.id ?? ""), name: plain(c?.title ?? c?.name, 60) || "Category", weight: Number(c?.weight) > 0 ? Number(c.weight) : 0, e: 0, p: 0, n: 0 }));
  const weighted = cats.some((c) => c.weight > 0);
  if (!weighted) cats = [{ id: "", name: "All work", weight: 100, e: 0, p: 0, n: 0 }];
  else { const rules = gradingRules(entry, list); for (const c of cats) if (rules.get(c.id)?.each) c.each = true; }
  for (const r of rows) {
    if (!r.p) continue;
    const c = weighted ? cats.find((k) => k.id === r.cat) : cats[0];
    if (c) { c.e += c.each ? r.e / r.p : r.e; c.p += c.each ? 1 : r.p; c.n++; }
  }
  // extra credit (work out of 0) goes on top of what's there
  for (const r of gradeRows(entry)) {
    const c = weighted ? cats.find((k) => k.id === String(r?.category_id ?? "")) : cats[0], extra = Number(r?.grade);
    if (c && c.p > 0 && extra > 0 && !Number(r?.max_points) && !Number(r?.exception)) c.e += c.each ? extra / 100 : extra;
  }
  const counted = cats.filter((c) => c.weight > 0 && c.p > 0);
  const W = counted.reduce((s, c) => s + c.weight, 0);
  const mine = W ? (counted.reduce((s, c) => s + c.weight * (c.e / c.p), 0) / W) * 100 : null;
  return { cats, weighted, rows, mine };
}
/** The class's grade with one more score in `cat` (earned of `pts`). */
export function gradeWith(cats: GCat[], cat: GCat, earned: number, pts: number): number {
  const xs = cats.map((c) => (c === cat ? { ...c, e: c.e + (c.each ? earned / pts : earned), p: c.p + (c.each ? 1 : pts) } : c)).filter((c) => c.weight > 0 && c.p > 0);
  const W = xs.reduce((s, c) => s + c.weight, 0);
  return W ? (xs.reduce((s, c) => s + c.weight * (c.e / c.p), 0) / W) * 100 : 0;
}
/** What `pts` more points in `cat` must score (percent) for the class to reach `target` percent. */
export function neededIn(cats: GCat[], cat: GCat, target: number, pts: number): number {
  const others = cats.filter((c) => c !== cat && c.weight > 0 && c.p > 0);
  const W = others.reduce((s, c) => s + c.weight, 0) + cat.weight;
  const rest = others.reduce((s, c) => s + c.weight * (c.e / c.p), 0);
  const one = cat.each ? 1 : pts;
  const x = (((target / 100) * W - rest) / cat.weight) * (cat.p + one) - cat.e;
  return (x / one) * 100;
}

/** A number from the calculator (askMath.ts): arithmetic, powers, square roots, percents, gcd and lcm. Null when it isn't one. */
export function calc(expr: string): number | null {
  const r = mathEval(expr);
  return r.ok ? r.value : null;
}

/** A date the student wrote ("2026-12-18", "Dec 18", "12/18") as UTC midnight, the next one from today. */
function parseDay(v: unknown, now: number): number | null {
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const y = new Date(now).getUTCFullYear();
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})/);
  const mon = m ? MON.findIndex((x) => x.toLowerCase() === m![1].toLowerCase()) : -1;
  let ms: number | null = mon >= 0 ? Date.UTC(y, mon, +m![2]) : null;
  const n = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (n) ms = Date.UTC(y, +n[1] - 1, +n[2]);
  if (ms !== null && ms < now - (now % DAY) - 60 * DAY) ms = Date.UTC(y + 1, new Date(ms).getUTCMonth(), new Date(ms).getUTCDate());
  return ms;
}

// ---------- the other tools ----------

async function runMore(name: ToolName, a: Record<string, unknown>, ctx: ToolContext, rd: ReturnType<typeof reader>): Promise<Omit<ToolResult, "reads">> {
  const now = ctx.now, today = now - (now % DAY);
  const showNames = rd.may("courses");
  const cname = (id: string, cs: { id: string; name: string }[]) => (showNames ? cs.find((c) => c.id === id)?.name ?? "" : "");
  const classHref = (id: string, tab = "") => `/course-hub?course=${enc(id)}${tab}`;
  const workHref = (sid: string, aid: string) => `/course-hub?course=${enc(sid)}&a=${enc(aid)}`;
  const pick = async (withGrades = false) => {
    const all = await rd.classes(withGrades);
    const { list, unknown } = classesNamed(all, showNames ? a.class : "");
    return { all, list, unknown };
  };
  const unknownClass = (all: { name: string }[]) => none(name, a, `No class matches "${plain(a.class, 60)}".`, showNames ? [`The classes are: ${all.map((c) => c.name).join(", ")}.`] : []);
  /** One class the question is about: asks which one when it's unclear. */
  const oneClass = async (withGrades = false) => {
    const all = await rd.classes(withGrades);
    const { list, unknown } = classesNamed(all, a.class);
    if (!String(a.class ?? "").trim() || list.length !== 1) {
      return { err: none(name, a, unknown ? `No class matches "${plain(a.class, 60)}".` : "Which class? Name one to work this out.", [`The classes are: ${all.map((c) => c.name).join(", ")}.`]) };
    }
    return { c: list[0] as any, all };
  };
  /** Every assignment in these classes, with its due time and (when allowed and needed) its score. */
  const work = async (list: { id: string }[], scores = false) => {
    const grades = scores && rd.may("grades") ? await rd.grades().catch(() => null) : null;
    const out: { sid: string; aid: string; title: string; due?: number; sc: { earned: number; possible: number } | null; raw: Raw }[] = [];
    await Promise.all(list.map(async (c) => {
      for (const x of (await rd.assignments(c.id).catch(() => [])) ?? []) {
        const aid = String(x?.id ?? "");
        out.push({ sid: c.id, aid, title: plain(x?.title) || "Untitled", due: dueMs(x?.due), sc: grades && aid ? assignmentScore(grades, c.id, aid) : null, raw: x });
      }
    }));
    return out;
  };
  const scoreTxt = (sc: { earned: number; possible: number }) => (sc.possible > 0 ? `${num(sc.earned)}/${num(sc.possible)} (${num((sc.earned / sc.possible) * 100)}%)` : `${num(sc.earned)} points`);
  const dueTxt = (ms?: number) => (ms === undefined ? "" : `Due ${whenLabel(ms)}${ms >= today ? ` (${fromNow(ms, now)})` : ""}`);

  switch (name) {
    case "find_drafts": {
      // what was started from assignments: names and when, from our own storage (Canva's and Google Drive's lists)
      const rows = ctx.drafts ? await ctx.drafts().catch(() => null) : [];
      if (rows === null) return none(name, a, "Your drafts couldn't be read just now.");
      const app = String(a.app ?? "any");
      const { all, list, unknown } = rd.may("courses") ? await pick() : { all: [] as { id: string; name: string }[], list: [] as { id: string; name: string }[], unknown: false };
      if (unknown) return unknownClass(all);
      const ids = new Set(list.map((c) => c.id));
      const xs = rows.filter((d) => (app === "any" || d.app === app) && (!rd.may("courses") || list.length === all.length || ids.has(d.section))).sort((p, q) => q.editedAt - p.editedAt);
      if (!xs.length) return none(name, a, `No ${app === "canva" ? "Canva " : app === "gdrive" ? "Google Drive " : ""}drafts${list.length < all.length && rd.may("courses") ? ` in ${list.map((c) => c.name).join(", ")}` : ""}. Drafts are the Canva designs and Google Drive files you start from an assignment with Edit in Canva or Edit in Google Drive.`);
      // which assignment each is for, when assignments may be read (from the lists already read for this question)
      const titles = new Map<string, { title: string; due?: number }>();
      if (rd.may("assignments")) await Promise.all([...new Set(xs.map((d) => d.section))].slice(0, 8).map(async (sid) => {
        for (const x of (await rd.assignments(sid).catch(() => [])) ?? []) titles.set(`${sid}/${x?.id}`, { title: plain(x?.title) || "Untitled", due: dueMs(x?.due) });
      }));
      const KIND = (d: DraftRow) => d.app === "canva" ? "Canva design" : ({ docx: "Google Doc", doc: "Google Doc", pptx: "Google Slides", ppt: "Google Slides", xlsx: "Google Sheet", xls: "Google Sheet" } as Record<string, string>)[d.ext] ?? "Google Drive file";
      return result(name, a, `Your drafts${app === "canva" ? " in Canva" : app === "gdrive" ? " in Google Drive" : ""}, newest edit first`, xs.map((d) => {
        const w = titles.get(`${d.section}/${d.assignment}`);
        return { title: d.name, kind: "file" as any, href: workHref(d.section, d.assignment),
          sub: [KIND(d), w ? `for ${w.title}` : "", cname(d.section, all), w?.due !== undefined ? dueTxt(w.due) : "", d.editedAt ? `edited ${fromNow(d.editedAt, now)}` : ""].filter(Boolean).join(" · ") };
      }), [], 20);
    }
    case "today": {
      const d = new Date(now);
      const facts = [`Today is ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}.`];
      const until = a.until ? parseDay(a.until, now) : null;
      if (a.until && until === null) facts.push(`"${plain(a.until, 40)}" isn't a date I can read.`);
      if (until !== null) { const n = Math.round((until - today) / DAY); facts.push(`${whenLabel(until)} is ${n === 0 ? "today" : n > 0 ? `${n} ${n === 1 ? "day" : "days"} from today` : `${-n} days ago`}${n > 0 ? ` (${Math.floor(n / 7)} ${Math.floor(n / 7) === 1 ? "week" : "weeks"} and ${n % 7} ${n % 7 === 1 ? "day" : "days"}; ${Math.round(n * 5 / 7)} school days or so)` : ""}.`); }
      return none(name, a, facts.join(" "), facts);
    }
    case "calculate": {
      // our code says the result, or what it can't work out, as it is: the model doesn't write around it (it made
      // up a number when told the calculator couldn't do something)
      const r = mathEval(String(a.expression ?? ""));
      if (!r.ok) return { ...none(name, a, r.why), answer: r.why };
      const t = /^factor\(/i.test(tidyExpr(String(a.expression ?? ""))) ? r.text : `${plain(a.expression, 120)} = ${r.text}`;
      return { ...none(name, a, t, [t]), answer: t };
    }
    case "letter_for": {
      const p = Number(a.percent);
      if (!Number.isFinite(p)) return none(name, a, "Give a percent to look up.");
      const L = letterFromPct(p);
      const t = `${num(p)}% is ${/^[AEFH]/.test(L) ? "an" : "a"} ${L} (${GPA_SCALE[L]?.toFixed(1) ?? "0.0"} GPA points) on the usual US scale; your school's scale may differ a little.`;
      return none(name, a, t, [t]);
    }
    case "ask_back":
      return none(name, a, plain(a.question, 200) || "Which class do you mean?");

    case "list_tools": {
      // ready when every box one of its lookups needs is ticked; otherwise the box to turn on
      const items = ABILITIES.map((x) => {
        const ready = x.tools.some((t) => allows(TOOL_PERM[t], ctx.perms, ctx.messages));
        const need = ready ? [] : [...new Set(TOOL_PERM[x.tools[0]].filter((n) => !allows([n], ctx.perms, ctx.messages)))];
        // an example to try, not a link: the app types it into the question box when it's clicked (Dec 2026)
        return { title: x.title, kind: "example" as any, href: "", sub: ready ? `Try: "${x.ask}"` : `Off: turn on ${need.map((n) => `"${PERM_LABEL[n]}"`).join(" and ")}` };
      });
      const on = items.filter((x) => x.sub.startsWith("Try"));
      return result(name, a, "What Ask A.I. can do", items, [
        `Ask A.I. answers questions about the student's own classes, grades, assignments and school work in Schoology, using only the boxes they ticked. ${on.length} of the ${items.length} things it can do are ready; the rest need a box turned on in Settings > A.I. Models.`,
        "It can't change anything in Schoology, turn work in, or send messages, and it doesn't answer questions about anything other than school work and using Averages.",
      ], 20);
    }
    case "available_permissions": {
      const items = BOXES.map((b) => {
        const yes = b === "messages" ? ctx.messages : ctx.perms.includes(b);
        return { title: PERM_LABEL[b], kind: "link" as any, href: SETTINGS_URL, sub: yes ? `On · ${PERM_WHAT[b]}` : "Off" };
      });
      const n = items.filter((x) => x.sub.startsWith("On")).length;
      return result(name, a, "Your Ask A.I. boxes", items, [
        `${n} of the ${items.length} boxes are on. On: ${items.filter((x) => x.sub.startsWith("On")).map((x) => x.title).join(", ") || "none"}. Off: ${items.filter((x) => x.sub === "Off").map((x) => x.title).join(", ") || "none"}.`,
        "They're changed in Settings > A.I. Models > Ask A.I. Ask A.I. never reads anything a box that's off covers.",
      ], 20);
    }

    case "recent_grades": {
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const grades = await rd.grades();
      const titles = new Map<string, string>(), tests = new Set<string>();
      await Promise.all(list.map(async (c) => { for (const x of (await rd.assignments(c.id).catch(() => [])) ?? []) { titles.set(`${c.id}/${x?.id}`, plain(x?.title) || "Untitled"); if (String(x?.type) === "assessment") tests.add(`${c.id}/${x?.id}`); } }));
      // "my last quiz": only that kind, by its title (a test is also what Schoology calls one)
      const kind = String(a.kind ?? "any"), re = KIND_RE[kind];
      // (homework is what students call anything that isn't a test or a quiz)
      const isKind = (k: string) => !re || (kind === "homework" && !tests.has(k) && !KIND_RE.test.test(titles.get(k) ?? "") && !KIND_RE.quiz.test(titles.get(k) ?? "")) || re.test(titles.get(k) ?? "") || (kind === "test" && tests.has(k) && !KIND_RE.quiz.test(titles.get(k) ?? ""));
      const kindName = re ? ({ test: "test", quiz: "quiz", homework: "homework", project: "project", essay: "essay", lab: "lab" } as Record<string, string>)[kind] : "";
      const ids = new Set(list.map((c) => c.id));
      const rows: { ref: AskRef; at: number; due: number }[] = [];
      for (const g of grades) {
        const sid = String(g?.section_id ?? g?.id ?? "");
        if (!ids.has(sid)) continue;
        for (const r of gradeRows(g)) {
          const sc = scoreOf(r), aid = String(r?.assignment_id ?? "");
          if (!sc || !isKind(`${sid}/${aid}`)) continue;
          const ts = (Number(r?.timestamp) || 0) * 1000, at = ts && ctx.zone ? wallClock(ts, ctx.zone) : ts;
          rows.push({ at, due: 0, ref: { title: titles.get(`${sid}/${aid}`) ?? "Graded work", kind: "assignment", href: workHref(sid, aid),
            sub: [cname(sid, all), scoreTxt(sc), at ? `graded ${fromNow(at, now)}` : ""].filter(Boolean).join(" · ") } });
        }
      }
      // graded time when Schoology gives one; else the due date stands in (and the heading says so)
      const timed = rows.some((r) => r.at);
      const today = now - (now % DAY), sunday = today - new Date(now).getUTCDay() * DAY, days = Number(a.days) || 0;
      const SPAN: Record<string, [number, number, string]> = { today: [today, today + DAY, "today"], yesterday: [today - DAY, today, "yesterday"], this_week: [today - 6 * DAY, today + DAY, "the last 7 days"],
        last_week: [sunday - 7 * DAY, sunday, "last week"], past_month: [today - 29 * DAY, today + DAY, "the last 30 days"] };
      const span = !timed ? undefined : days ? [today - (days - 1) * DAY, today + DAY, `the last ${days} days`] as [number, number, string] : SPAN[String(a.when)];
      if (span) rows.splice(0, rows.length, ...rows.filter((r) => r.at >= span[0] && r.at < span[1]));
      if (!timed) {
        const dues = new Map<string, number>();
        await Promise.all(list.map(async (c) => { for (const x of (await rd.assignments(c.id).catch(() => [])) ?? []) { const d = dueMs(x?.due); if (d) dues.set(workHref(c.id, String(x?.id)), d); } }));
        for (const r of rows) r.due = dues.get(r.ref.href) ?? 0;
      }
      rows.sort((x, y) => (timed ? y.at - x.at : y.due - x.due));
      const inOne = list.length < all.length && showNames ? ` in ${list.map((c) => c.name).join(", ")}` : "";
      if (!rows.length && span) return none(name, a, `No ${kindName ? `${kindName} ` : ""}grades from ${span[2]}${inOne}.`);
      if (!rows.length) return none(name, a, kindName ? `No ${kindName} grades yet${inOne}.` : `No grades yet${inOne}.`);
      // "what's my most recent quiz grade": that one, said by our code
      if (a.about === "last") {
        const x = rows[0].ref, sc = String(x.sub).split(" · ").find((p) => /^[\d.]+(?:\/| points)/.test(p)) ?? "";
        return { name, args: a, head: `Your most recent ${kindName ? `${kindName} ` : ""}grade${inOne}`, items: [x], more: 0, facts: [], answer: `Your most recent ${kindName ? `${kindName} ` : ""}grade${inOne} is ${sc} on ${x.title}.${timed ? "" : " (Schoology didn't say when each was graded, so this goes by due date.)"}` };
      }
      return result(name, a, `${span ? `${kindName ? `${kindName[0].toUpperCase()}${kindName.slice(1)} grades` : "Grades"} from ${span[2]}, newest first` : timed ? `Your newest ${kindName ? `${kindName} ` : ""}grades, most recently graded first` : "Your graded work, latest due first (Schoology didn't say when each was graded)"}${list.length < all.length && showNames ? ` in ${list.map((c) => c.name).join(", ")}` : ""}`, rows.map((r) => r.ref), [], Math.min(15, Math.max(1, Number(a.count) || 10)));
    }

    case "missing_work": {
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const grades = await rd.grades();
      const flagged = new Set<string>();
      for (const g of grades) for (const r of gradeRows(g)) if (Number(r?.exception) === 3) flagged.add(`${g?.section_id ?? g?.id}/${r?.assignment_id}`);
      const extra = gradedExtra(grades);   // extra credit with its points isn't missing
      const xs = (await work(list, true)).filter((x) => !extra.has(`${x.sid}:${x.aid}`)).filter((x) => flagged.has(`${x.sid}/${x.aid}`) || (!x.sc && x.due !== undefined && x.due < now));
      xs.sort((p, q) => (q.due ?? 0) - (p.due ?? 0));
      if (!xs.length) return none(name, a, "Nothing missing or past due. 🎉");
      return result(name, a, "Missing or past due with no grade, newest first", xs.map((x) => ({ title: x.title, kind: "assignment", href: workHref(x.sid, x.aid),
        sub: [cname(x.sid, all), flagged.has(`${x.sid}/${x.aid}`) ? "Marked missing" : "No grade yet", x.due !== undefined ? `was due ${whenLabel(x.due)}` : ""].filter(Boolean).join(" · ") })),
        ["Past due with no grade can also mean it was turned in and isn't graded yet."]);
    }

    case "upcoming_tests": case "next_due": case "workload": case "study_plan": {
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const days = name === "workload" ? Math.min(31, Math.max(1, Number(a.days) || 14)) : name === "study_plan" ? Math.min(31, Math.max(1, Number(a.days) || 7))
        : name === "upcoming_tests" ? ({ this_week: 7, next_week: 14, upcoming: 60 } as Record<string, number>)[String(a.when)] ?? 30 : 60;
      const start = name === "upcoming_tests" && a.when === "next_week" ? today + 7 * DAY : now;
      const all0 = await work(list, rd.may("grades"));
      let xs = all0.filter((x) => x.due !== undefined && x.due >= start && x.due < today + days * DAY && !x.sc);
      // what to work on next starts with what's overdue: past due in the last 30 days with no grade (only when grades can
      // be read; without them every past assignment would look ungraded)
      const overdue = (name === "study_plan" || name === "next_due") && rd.may("grades")
        ? all0.filter((x) => x.due !== undefined && x.due < now && x.due >= today - 30 * DAY && !x.sc).sort((p, q) => p.due! - q.due!) : [];
      const pastNote = overdue.length ? [`${overdue.length} ${overdue.length === 1 ? "is" : "are"} past due with no grade, listed first. Past due with no grade can also mean it was turned in and isn't graded yet.`]
        : (name === "study_plan" || name === "next_due") && !rd.may("grades") ? [`Past-due work isn't included: without "${PERM_LABEL.grades}" it can't be told what's already graded.`] : [];
      if (name === "upcoming_tests") xs = xs.filter((x) => KIND_RE.test.test(x.title) || KIND_RE.quiz.test(x.title) || String(x.raw?.type) === "assessment");
      xs.sort((p, q) => p.due! - q.due!);
      const pts = (x: Raw) => Number(x?.max_points) || 0;
      if (!xs.length && !overdue.length) return none(name, a, name === "upcoming_tests" ? "No tests or quizzes coming up." : `Nothing due in the next ${days} days.`, pastNote);
      const late = (x: (typeof overdue)[number]) => ({ title: x.title, kind: "assignment" as const, href: workHref(x.sid, x.aid),
        sub: ["Overdue · start today", cname(x.sid, all), `was due ${whenLabel(x.due!)} (${fromNow(x.due!, now)})`, pts(x.raw) ? `${pts(x.raw)} pts` : ""].filter(Boolean).join(" · ") });
      if (name === "workload") {
        const by = new Map<number, typeof xs>();
        for (const x of xs) { const d = x.due! - (x.due! % DAY); by.set(d, [...(by.get(d) ?? []), x]); }
        const daysList = [...by.entries()].sort((p, q) => q[1].length - p[1].length || p[0] - q[0]);
        return result(name, a, `How much is due each day in the next ${days} days, busiest first`, daysList.map(([d, ws]) => ({ title: `${whenLabel(d)} (${fromNow(d, now)}): ${ws.length} due`, kind: "event" as any,
          href: "/calendar", sub: ws.map((w) => `${w.title}${pts(w.raw) ? ` (${pts(w.raw)} pts)` : ""}`).join(", ") })), [`${xs.length} things due in the next ${days} days.`]);
      }
      if (name === "study_plan") {
        // bigger work starts earlier: 100+ points 3 days ahead, 30+ two days, the rest the day before
        const plan = xs.map((x) => { const lead = pts(x.raw) >= 100 ? 3 : pts(x.raw) >= 30 ? 2 : 1; return { x, startOn: Math.max(today, x.due! - (x.due! % DAY) - lead * DAY) }; })
          .sort((p, q) => p.startOn - q.startOn || q.x.raw?.max_points - p.x.raw?.max_points);
        return result(name, a, `A plan for the next ${days} days, in the order to start${overdue.length ? ", overdue work first" : ""}`, [...overdue.map(late), ...plan.map(({ x, startOn }) => ({ title: x.title, kind: "assignment" as const, href: workHref(x.sid, x.aid),
          sub: [`Start ${startOn <= today ? "today" : whenLabel(startOn).split(" · ")[0]}`, cname(x.sid, all), dueTxt(x.due), pts(x.raw) ? `${pts(x.raw)} pts` : ""].filter(Boolean).join(" · ") }))],
          ["The start days are a suggestion from each one's due date and points (bigger work starts earlier).", ...pastNote]);
      }
      return result(name, a, name === "upcoming_tests" ? "Tests and quizzes coming up, soonest first" : `Due next, soonest first${overdue.length ? ", overdue work first" : ""}`, [...overdue.map(late), ...xs.map((x) => ({ title: x.title, kind: "assignment" as const, href: workHref(x.sid, x.aid),
        sub: [cname(x.sid, all), dueTxt(x.due), pts(x.raw) ? `${pts(x.raw)} pts` : ""].filter(Boolean).join(" · ") }))], pastNote, name === "next_due" ? Math.min(15, Math.max(1, Number(a.count) || 5) + overdue.length) : 15);
    }

    case "class_summary": case "open_item_class" as any: {
      const one = await oneClass(rd.may("grades"));
      if ("err" in one) return one.err!;
      const c = one.c;
      const facts: string[] = [];
      const refs: AskRef[] = [{ title: c.name, kind: "class", href: classHref(c.id, rd.may("grades") ? "#grades" : ""), sub: rd.may("grades") ? (c.grade && c.grade !== "—" ? `Current grade ${c.grade} (${num(c.pct)}%)${rd.may("gpa") && c.predicted && c.predicted !== "—" ? ` · on track for ${c.predicted}` : ""}` : "No grade yet") : "Class" }];
      if (c.period) facts.push(`Period ${c.period}.`);
      if (rd.may("contacts")) { const t = await rd.teachersOf(c.id).catch(() => []); if (t.length) facts.push(`Teacher: ${t.map((x) => x.name).join(", ")}.`); }
      if (rd.may("assignments")) {
        const xs = await work([c], rd.may("grades"));
        const graded = xs.filter((x) => x.sc).length, upcoming = xs.filter((x) => x.due !== undefined && x.due >= now && !x.sc).sort((p, q) => p.due! - q.due!);
        const past = xs.filter((x) => !x.sc && x.due !== undefined && x.due < now).length;
        facts.push(`${xs.length} assignments: ${rd.may("grades") ? `${graded} graded, ` : ""}${upcoming.length} coming up${rd.may("grades") ? `, ${past} past due with no grade` : ""}.`);
        for (const x of upcoming.slice(0, 3)) refs.push({ title: x.title, kind: "assignment", href: workHref(x.sid, x.aid), sub: ["Next up", dueTxt(x.due)].join(" · ") });
      }
      // "how am I doing in Biology": the grade, said by our code (the model isn't asked for a number)
      const how = a.about === "grade" && rd.may("grades") ? (c.grade && c.grade !== "—" ? `You have ${/^[AEF]/.test(c.grade) ? "an" : "a"} ${c.grade} (${num(c.pct)}%) in ${c.name}${rd.may("gpa") && c.predicted && c.predicted !== "—" && c.predicted !== c.grade ? `, and you're on track for ${/^[AEF]/.test(c.predicted) ? "an" : "a"} ${c.predicted}` : ""}.` : `${c.name} has no grade yet.`) : "";
      return { name, args: a, head: `${c.name} at a glance`, items: refs, more: 0, facts, ...(how ? { answer: how } : {}) };
    }

    case "class_schedule": {
      const cs = (await rd.classes(false)) as any[];
      const list = [...cs].sort((x, y) => (x.period === "" ? 99 : x.period) - (y.period === "" ? 99 : y.period));
      return result(name, a, list.some((c) => c.period) ? "Your classes by period" : "Your classes (Schoology doesn't list periods for them)", list.map((c) => ({ title: c.name, kind: "class", href: classHref(c.id),
        sub: c.period ? [`Period ${c.period}`, c.section].filter(Boolean).join(" · ") : "No period listed" })), list.some((c) => c.period) ? [] : ["Schoology doesn't say which period any class is, so the period isn't known."], 20);
    }

    case "grade_breakdown": case "what_it_takes": case "what_if": {
      const one = await oneClass(true);
      if ("err" in one) return one.err!;
      const c = one.c;
      const gb = await gradebookOf(c.id, rd);
      const facts: string[] = [];
      const reported = typeof c.pct === "number" && c.grade !== "—" ? c.pct : null;
      // every what-if starts from Schoology's own grade: our math only says how much one more score moves it
      const offset = reported !== null && gb.mine !== null ? reported - gb.mine : 0;
      const base = reported ?? gb.mine;
      if (reported !== null) facts.push(`${c.name}'s current grade: ${c.grade} (${num(reported)}%), as Schoology shows it.`);
      if (gb.mine !== null && reported !== null && Math.abs(gb.mine - reported) > 1.5)
        facts.push(`Your scores alone come to ${num(gb.mine)}% (Schoology also counts things it doesn't share, like dropped scores or extra credit), so what-ifs start from Schoology's ${num(reported)}% and add how much the new score moves it.`);
      const catsIn = gb.weighted ? gb.cats.filter((k) => k.weight > 0) : gb.cats;
      if (name === "grade_breakdown") {
        const now_ = reported !== null ? `${c.name} is at ${c.grade} (${num(reported)}%) on Schoology` : gb.mine !== null ? `Your scores in ${c.name} come to ${num(gb.mine)}%` : `${c.name} has nothing graded yet`;
        const how = gb.weighted ? `It's weighted by category: ${catsIn.map((k) => `${k.name} ${num(k.weight)}%`).join(", ")}.` : "Every point counts the same.";
        return { ...result(name, a, `How ${c.name}'s grade is made up${gb.weighted ? "" : " (every point counts the same)"}`, catsIn.map((k) => ({ title: k.name, kind: "grade" as any, href: classHref(c.id, "#grades"),
          sub: [gb.weighted ? `${num(k.weight)}% of the grade` : "", k.p ? `${num((k.e / k.p) * 100)}% (${k.each ? `the average of ${k.n} graded` : `${num(k.e)}/${num(k.p)} over ${k.n} graded`})` : "nothing graded yet"].filter(Boolean).join(" · ") })), facts, 20), answer: `${now_}. ${how}` };
      }
      const pts = Number(a.points) > 0 ? Number(a.points) : 100;
      const want = String(a.category ?? "").toLowerCase();
      const catHit = want ? catsIn.filter((k) => k.name.toLowerCase().includes(want) || want.includes(k.name.toLowerCase().replace(/s$/, ""))) : [];
      const which = catHit.length ? catHit : catsIn;
      if (name === "what_it_takes") {
        const target = targetPct(a.target);
        if (target === null) return none(name, a, "What grade are you aiming for? Say a letter (A, B+) or a percent.", facts);
        const items = which.map((k) => {
          const need = neededIn(gb.cats, k, target - offset, pts);
          const say = need > 100 ? `Out of reach with one ${pts}-point assignment (it would take ${num(need)}%)` : need <= 0 ? "Already there, even with a 0" : `You need ${num(Math.ceil(need * 10) / 10)}% (${num(Math.ceil((need / 100) * pts * 10) / 10)}/${num(pts)})`;
          return { title: gb.weighted ? `If it's ${k.name}` : `A ${num(pts)}-point assignment`, kind: "grade" as any, href: classHref(c.id, "#grades"), sub: `${say} to reach ${num(target)}%${gb.weighted ? ` · ${k.name} is ${num(k.weight)}% of the grade` : ""}` };
        });
        const needs = which.map((k) => neededIn(gb.cats, k, target - offset, pts));
        const goal = `${num(target)}% in ${c.name}`;
        const say1 = (n: number) => n > 100 ? `it's out of reach with one ${num(pts)}-point assignment (it would take ${num(n)}%)` : n <= 0 ? "you're already there, even with a 0" : `you need ${num(Math.ceil(n * 10) / 10)}% (${num(Math.ceil((n / 100) * pts * 10) / 10)}/${num(pts)})`;
        const answer = base !== null && base >= target && needs.every((n) => n <= 0) ? `You're already at ${num(base)}% in ${c.name}, above ${num(target)}%, even with a 0 on your next ${num(pts)}-point assignment.`
          : needs.length === 1 && needs[0] > 100 ? `Reaching ${goal} is out of reach with one ${num(pts)}-point assignment (it would take ${num(needs[0])}%).`
          : needs.length === 1 ? `To reach ${goal}, ${say1(needs[0])} on your next ${num(pts)}-point assignment.`
          : needs.every((n) => n > 100) ? `Reaching ${goal} is out of reach with one ${num(pts)}-point assignment, whichever category it's in.`
          : `To reach ${goal}, it depends on the category: ${which.map((k, i) => `${k.name}: ${say1(needs[i])}`).join("; ")}.`;
        return { ...result(name, a, `What it takes to get ${String(a.target).toUpperCase().replace(/^(\d.*)$/, "$1%")} in ${c.name} with your next ${num(pts)}-point assignment`, items, [...facts, "Worked out from Schoology's current grade and your scores in each category, assuming nothing else changes."], 20), answer };
      }
      // what_if: "80", "80%", "40/50"
      const s = String(a.score ?? "").trim();
      const frac = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
      const earnedPct = frac ? (Number(frac[1]) / Number(frac[2])) * 100 : parseFloat(s.replace("%", ""));
      const P = frac ? Number(frac[2]) : pts;
      if (!Number.isFinite(earnedPct)) return none(name, a, "What score? Say a percent (80) or points (40/50).", facts);
      const after = which.map((k) => Math.max(0, gradeWith(gb.cats, k, (earnedPct / 100) * P, P) + offset));
      const move = (g: number) => (base !== null ? `, ${g >= base ? "up" : "down"} ${num(Math.abs(g - base))} points from ${num(base)}%` : "");
      const items = which.map((k, i) => ({ title: gb.weighted ? `If it's ${k.name}` : `A ${num(P)}-point assignment`, kind: "grade" as any, href: classHref(c.id, "#grades"),
        sub: `${c.name} would be ${num(after[i])}% (${letterFromPct(after[i])})${move(after[i])}` }));
      const got = frac ? `${frac[1]}/${frac[2]}` : `${num(earnedPct)}%`;
      const lo = Math.min(...after), hi = Math.max(...after);
      const answer = after.length === 1 || hi - lo < 0.05 ? `With ${got} on it, ${c.name} would be ${num(after[0])}% (${letterFromPct(after[0])})${move(after[0])}.`
        : `With ${got} on it, ${c.name} would be between ${num(lo)}% (${letterFromPct(lo)}) and ${num(hi)}% (${letterFromPct(hi)}), depending on its category${base !== null ? ` (now ${num(base)}%)` : ""}.`;
      return { ...result(name, a, `If you get ${got} on a ${num(P)}-point assignment in ${c.name}`, items, facts, 20), answer };
    }

    case "grade_trend": case "predicted_grades": {
      const { all, list, unknown } = await pick(true);
      if (unknown) return unknownClass(all);
      const grades = name === "grade_trend" ? await rd.grades() : [];
      const items: AskRef[] = [];
      for (const c of list as any[]) {
        if (name === "predicted_grades") {
          if (c.predicted && c.predicted !== "—") items.push({ title: c.name, kind: "class", href: classHref(c.id, "#grades"), sub: `On track for ${c.predicted}${typeof c.predictedPct === "number" ? ` (${num(c.predictedPct)}%)` : ""} · now ${c.grade} · trending ${c.trend}` });
          continue;
        }
        const entry = grades.find((g) => String(g?.section_id ?? g?.id ?? "") === c.id);
        const pts = gradeRows(entry).map((r) => ({ sc: scoreOf(r), at: Number(r?.timestamp) || 0 })).filter((r) => r.sc).sort((x, y) => x.at - y.at).map((r) => (r.sc!.earned / r.sc!.possible) * 100);
        if (pts.length < 3) continue;
        const recent = pts.slice(-4), avg = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
        const d = avg(recent) - avg(pts);
        items.push({ title: c.name, kind: "class", href: classHref(c.id, "#grades"), sub: `Last ${recent.length} scores average ${num(avg(recent))}% vs ${num(avg(pts))}% for the term · ${d > 2 ? "going up" : d < -2 ? "going down" : "steady"}` });
      }
      if (!items.length) return none(name, a, name === "grade_trend" ? "Not enough graded work yet to see a trend." : "No predictions yet.");
      return result(name, a, name === "grade_trend" ? "How your grades are going lately" : "What each class is on track for", items, [], 20);
    }

    case "teacher_comments": {
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const rows = (await Promise.all(list.map(async (c) => (await gradebookOf(c.id, rd)).rows.filter((r) => r.comment).map((r) => ({ r, c }))))).flat().sort((x, y) => y.r.at - x.r.at);
      if (!rows.length) return none(name, a, "No comments from your teachers on graded work.");
      return result(name, a, "Teachers' comments on your work, newest first", rows.map(({ r, c }) => ({ title: r.title, kind: "assignment", href: workHref(c.id, r.id),
        sub: [cname(c.id, all), r.p ? `${num(r.e)}/${num(r.p)}` : "", `"${r.comment.slice(0, 140)}"`].filter(Boolean).join(" · ") })), rows.slice(0, 8).map(({ r }) => `Comment on ${r.title}: ${r.comment}`));
    }

    case "gpa_what_if": {
      const one = await oneClass(true);
      if ("err" in one) return one.err!;
      const L = String(a.letter ?? "").toUpperCase().replace(/\s+/g, "");
      if (!Object.prototype.hasOwnProperty.call(GPA_SCALE, L)) return none(name, a, "Which letter grade? (A, B+, C…)");
      const graded = (one.all as any[]).filter((c) => Object.prototype.hasOwnProperty.call(GPA_SCALE, c.grade));
      const gpa = (xs: any[]) => xs.reduce((s, c) => s + (c.id === one.c.id ? GPA_SCALE[L] : GPA_SCALE[c.grade]), 0) / xs.length;
      const before = graded.reduce((s, c) => s + GPA_SCALE[c.grade], 0) / (graded.length || 1);
      const withIt = graded.some((c) => c.id === one.c.id) ? graded : [...graded, one.c];
      const after = gpa(withIt);
      const t = `With ${L === "A" || L === "A+" || L === "A-" || L === "F" ? "an" : "a"} ${L} in ${one.c.name}, your GPA would be ${after.toFixed(2)} (now ${before.toFixed(2)}, unweighted 4.0 scale).`;
      return { ...none(name, a, t, [t]), answer: t };
    }

    case "check_turnin": {
      if (!String(a.name ?? "").trim()) return none(name, a, "Which assignment?");
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const xs = (await work(list)).filter((x) => nameHit(x.title, a.name));
      if (!a.name || !xs.length) return none(name, a, a.name ? `No assignment matching "${plain(a.name, 60)}".` : "Which assignment?");
      const x = xs.sort((p, q) => Math.abs((p.due ?? now) - now) - Math.abs((q.due ?? now) - now))[0];
      // Schoology answers 404 when nothing was turned in; any other failure means it isn't known
      const h = await rd.history(x.sid, x.aid).catch((e) => ((e as { status?: number })?.status === 404 ? {} : null));
      const newest = h ? adaptHistory(h, ctx.uid, ctx.zone ?? "UTC").find((r) => !r.draft) : undefined;
      const state = newest ? `Turned in ${whenLabel(newest.created)}${newest.late ? " (late)" : ""}` : h ? "Not turned in" : "Couldn't check the turn-in";
      const ref: AskRef = { title: x.title, kind: "assignment", href: workHref(x.sid, x.aid), sub: [cname(x.sid, all), state, newest?.files.length ? `${newest.files.length} ${newest.files.length === 1 ? "file" : "files"}` : "", dueTxt(x.due)].filter(Boolean).join(" · ") };
      const files = newest?.files.length ? `, with ${newest.files.map((f: any) => f.name ?? f.title ?? "a file").join(", ")}` : "";
      const answer = newest ? `Yes, you turned in ${x.title} ${whenLabel(newest.created)}${newest.late ? ", late" : ""}${files}.`
        : h ? `No, ${x.title} hasn't been turned in yet${x.due !== undefined ? ` (${x.due >= today ? "due" : "it was due"} ${whenLabel(x.due)})` : ""}.`
        : `I couldn't check whether you turned in ${x.title}: Schoology didn't answer. Check it on the assignment's page.`;
      return { name, args: a, head: `${x.title}: ${newest ? "turned in" : h ? "not turned in yet" : "couldn't check"}`, items: [ref], more: 0,
        facts: newest ? [`Turned in ${whenLabel(newest.created)}${newest.late ? ", late" : ""}${files}.`] : h ? [] : ["Schoology didn't answer the turn-in check, so whether it was turned in isn't known."], answer };
    }

    case "find_discussions": {
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const out: AskRef[] = [];
      await Promise.all(list.map(async (c) => { for (const d of (await rd.discussions(c.id).catch(() => [])) ?? []) out.push({ title: plain(d?.title) || "Discussion", kind: "assignment", href: workHref(c.id, String(d?.id ?? "")), sub: [cname(c.id, all), "Discussion", dueMs(d?.due) ? dueTxt(dueMs(d?.due)) : ""].filter(Boolean).join(" · ") }); }));
      if (!out.length) return none(name, a, "No discussions.");
      return result(name, a, "Discussions in your classes", out);
    }

    case "ls": {
      const path = String(a.path ?? "/").trim().replace(/\/+$/, "") || "/";
      const parts = path.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
      const go = (tool: ToolName, args: Record<string, unknown>) => runTool(tool, args, ctx, rd).then(({ reads: _r, ...r }) => ({ ...r, name, args: a }));
      if (!parts.length) {
        const dirs: [string, Need[]][] = [["classes", ["courses"]], ["calendar", ["calendar"]], ["messages", ["messages"]], ["turnins", ["turnins"]], ["teachers", ["contacts"]], ["gpa", ["gpa"]]];
        const open = dirs.filter(([, n]) => allows(n, ctx.perms, ctx.messages));
        return { name, args: a, head: `/ (${open.length})`, items: open.map(([d]) => ({ title: `/${d}`, kind: "class", href: d === "classes" ? "/courses" : `/${d === "turnins" ? "files" : d === "teachers" ? "contacts" : d === "gpa" ? "grades" : d}`, sub: "Folder" })), more: 0, facts: [] };
      }
      const [top, cls, sub] = parts;
      if (top === "classes" && !cls) return go("list_classes", {});
      if (top === "classes" && cls && !sub) {
        const subs: [string, ToolName][] = [["assignments", "find_assignments"], ["grades", "grade_breakdown"], ["files", "find_files"], ["materials", "find_materials"], ["posts", "find_updates"], ["teachers", "find_teachers"], ["discussions", "find_discussions"]];
        const open = subs.filter(([, t]) => allows(TOOL_PERM[t], ctx.perms, ctx.messages));
        return { name, args: a, head: `/classes/${cls} (${open.length})`, items: open.map(([d]) => ({ title: `/classes/${cls}/${d}`, kind: "class", href: "/courses", sub: "Folder" })), more: 0, facts: [] };
      }
      const map: Record<string, ToolName> = { assignments: "find_assignments", grades: "grade_breakdown", files: "find_files", materials: "find_materials", posts: "find_updates", updates: "find_updates", teachers: "find_teachers", discussions: "find_discussions" };
      if (top === "classes" && map[sub]) return go(map[sub], { class: cls });
      const tops: Record<string, [ToolName, Record<string, unknown>]> = { calendar: ["find_events", { when: "this_month" }], messages: ["find_messages", {}], turnins: ["find_turnins", {}], teachers: ["find_teachers", {}], gpa: ["get_gpa", {}], assignments: ["find_assignments", {}], files: ["find_files", {}] };
      if (tops[top]) return go(tops[top][0], tops[top][1]);
      return none(name, a, `Nothing at ${plain(path, 80)}. Try /, /classes or /classes/<class>/assignments.`);
    }

    case "open_item": {
      const kind = String(a.kind ?? "assignment");
      if (kind === "class") return runMore("class_summary", { class: a.class ?? a.name }, ctx, rd).then((r) => ({ ...r, name, args: a }));
      if (kind === "post") {
        if (!rd.may("updates")) return none(name, a, `Ask A.I. isn't allowed to read this: "${PERM_LABEL.updates}" is off in Settings > A.I. Models, so nothing was read.`);
        const { all, list } = await pick();
        const ids = new Set(list.map((c) => c.id));
        const ups = (await rd.updates()).COURSE_UPDATES.filter((u) => ids.has(u.courseId) && nameHit(`${u.body} ${u.from}`, a.name));
        if (!ups.length) return none(name, a, "No post like that.");
        const u = ups[0];
        return { name, args: a, head: `Post by ${u.from}${cname(u.courseId, all) ? ` in ${cname(u.courseId, all)}` : ""}`, items: [{ title: u.body.length > 90 ? u.body.slice(0, 88) + "…" : u.body, kind: "post" as any, href: `/course-hub?course=${enc(u.courseId)}&update=${enc(u.id)}#updates`, sub: [u.from, u.when].filter(Boolean).join(" · ") }], more: 0, facts: [`The whole post: ${u.body}`] };
      }
      if (kind === "message") {
        if (!ctx.messages) return none(name, a, `Ask A.I. isn't allowed to read this: "${PERM_LABEL.messages}" is off in Settings > A.I. Models, so nothing was read.`);
        const ms = (adaptMessages(await rd.inbox()) as Raw[]).filter((m) => nameHit(`${m.subject} ${m.from} ${m.preview}`, a.name));
        if (!ms.length) return none(name, a, "No message like that.");
        const m = ms[0];
        const rows = (await rd.thread(String(m.id)).catch(() => null)) ?? [];
        const lines = rows.slice(-6).map((r: Raw) => `${plain(r?.author_name ?? r?.name_display, 60) || "Someone"}: ${plain(r?.message, 500)}`);
        return { name, args: a, head: `Message: ${m.subject || "(No subject)"}`, items: [{ title: m.subject || m.preview || "(No subject)", kind: "message" as any, href: `/messages?thread=${enc(m.id)}`, sub: [m.from, m.time].filter(Boolean).join(" · ") }], more: 0,
          facts: lines.length ? lines.map((l: string) => `In the conversation: ${l}`) : [`Message from ${m.from}: ${m.preview}`] };
      }
      // an assignment: everything about it
      if (!rd.may("assignments")) return none(name, a, `Ask A.I. isn't allowed to read this: "${PERM_LABEL.assignments}" is off in Settings > A.I. Models, so nothing was read.`);
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const xs = (await work(list, rd.may("grades"))).filter((x) => nameHit(x.title, a.name));
      if (!a.name || !xs.length) return none(name, a, a.name ? `No assignment matching "${plain(a.name, 60)}".` : "Which assignment?");
      const words = String(a.name).toLowerCase();
      const x = xs.sort((p, q) => Number(q.title.toLowerCase() === words) - Number(p.title.toLowerCase() === words) || Math.abs((p.due ?? now) - now) - Math.abs((q.due ?? now) - now))[0];
      const raw = await rd.assignment(x.sid, x.aid).catch(() => x.raw);
      const d = adaptAssignmentDetail(raw, x.sid);
      const facts: string[] = [];
      if (d.description) facts.push(`Description: ${d.description.slice(0, 600)}`);
      if (d.maxPoints) facts.push(`Worth ${num(d.maxPoints)} points.`);
      if (x.due !== undefined) facts.push(`${dueTxt(x.due)}.`);
      if (x.sc) facts.push(`Score: ${scoreTxt(x.sc)}.`);
      else if (rd.may("grades")) facts.push("Not graded yet.");
      if (rd.may("grades")) { const gb = await gradebookOf(x.sid, rd).catch(() => null); const r = gb?.rows.find((r) => r.id === x.aid); if (r?.comment) facts.push(`Teacher's comment: ${r.comment}`); if (r?.missing) facts.push("Marked missing."); }
      if (d.submissions === "none") facts.push("It doesn't take a turn-in on Schoology.");
      else if (rd.may("turnins")) { const h = await rd.history(x.sid, x.aid).catch(() => null); const n = h ? adaptHistory(h, ctx.uid, ctx.zone ?? "UTC").find((r) => !r.draft) : undefined; facts.push(n ? `You turned it in ${whenLabel(n.created)}${n.late ? " (late)" : ""}.` : h ? "You haven't turned it in." : ""); }
      const items: AskRef[] = [{ title: x.title, kind: "assignment", href: workHref(x.sid, x.aid), sub: [cname(x.sid, all), dueTxt(x.due), x.sc ? scoreTxt(x.sc) : "", d.maxPoints && !x.sc ? `${num(d.maxPoints)} pts` : ""].filter(Boolean).join(" · ") }];
      if (rd.may("files")) for (const f of d.files.slice(0, 6)) items.push({ title: f.name, kind: "file" as any, href: `${workHref(x.sid, x.aid)}`, sub: `Attached to ${x.title}` });
      for (const l of d.links.slice(0, 4)) facts.push(`Attached link: ${l.title}`);
      // "how did I do on it": the score, or that there isn't one, said by our code (the model isn't asked for a number)
      const miss = facts.includes("Marked missing.");
      const score = a.about === "score" && rd.may("grades") ? (x.sc && !miss ? `You got ${scoreTxt(x.sc)} on ${x.title}.` : miss ? `${x.title} is marked missing${x.sc ? `, with ${scoreTxt(x.sc)}` : ", so it has no score"}.` : `${x.title} isn't graded yet.`) : "";
      return { name, args: a, head: x.title, items, more: 0, facts: facts.filter(Boolean), ...(score ? { answer: score } : {}) };
    }

    case "search": {
      const text = String(a.text ?? "").trim();
      const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 || /\d/.test(w));
      if (!words.length) return none(name, a, "What should I search for?");
      const hits: { ref: AskRef; score: number }[] = [];
      const score = (t: string) => { const s = t.toLowerCase(); return words.filter((w) => s.includes(w)).length; };
      const add = (t: string, ref: AskRef) => { const n = score(t); if (n) hits.push({ ref, score: n }); };
      const { all, list, unknown } = await pick();
      if (unknown) return unknownClass(all);
      const room = () => SCHOOLOGY_BUDGET - ctx.creds.trace.length - 2;
      const looked: string[] = [];
      if (rd.may("assignments") && room() > list.length) {
        looked.push("assignments");
        for (const x of await work(list)) add(`${x.title} ${plain(x.raw?.description, 400)}`, { title: x.title, kind: "assignment", href: workHref(x.sid, x.aid), sub: [cname(x.sid, all), "Assignment", dueTxt(x.due)].filter(Boolean).join(" · ") });
      }
      if (ctx.messages && room() > 1) {
        looked.push("messages");
        for (const m of adaptMessages(await rd.inbox().catch(() => [])) as Raw[]) add(`${m.subject} ${m.preview} ${m.from}`, { title: m.subject || m.preview || "(No subject)", kind: "message" as any, href: `/messages?thread=${enc(m.id)}`, sub: [m.from, "Message", m.time].filter(Boolean).join(" · ") });
      }
      if (rd.may("updates") && room() > list.length) {
        looked.push("teachers' posts");
        const ids = new Set(list.map((c) => c.id));
        for (const u of (await rd.updates().catch(() => ({ COURSE_UPDATES: [] as any[] }))).COURSE_UPDATES) if (ids.has(u.courseId)) add(`${u.body} ${u.from}`, { title: u.body.length > 90 ? u.body.slice(0, 88) + "…" : u.body, kind: "post" as any, href: `/course-hub?course=${enc(u.courseId)}&update=${enc(u.id)}#updates`, sub: [u.from, cname(u.courseId, all), "Post"].filter(Boolean).join(" · ") });
      }
      if ((rd.may("files") || rd.may("materials")) && room() > list.length) {
        looked.push(rd.may("files") ? "files" : "materials");
        for (const c of list) for (const d of (await rd.documents(c.id).catch(() => [])) ?? []) add(`${plain(d?.title)}`, { title: plain(d?.title) || "Document", kind: "material" as any, href: classHref(c.id, "#materials"), sub: [cname(c.id, all), "Course material"].filter(Boolean).join(" · ") });
        if (rd.may("files")) {
          const bySection: Record<string, { documents: Raw[] | null; assignments: Raw[] | null }> = {};
          for (const c of list) bySection[c.id] = { documents: await rd.documents(c.id).catch(() => null), assignments: await rd.assignments(c.id).catch(() => null) };
          for (const f of adaptCourseFiles(bySection).files) add(f.name, { title: f.name, kind: "file" as any, href: `/course-hub?course=${enc(f.course)}#materials/x${enc(f.id)}`, sub: [cname(f.course, all), "File", f.parentTitle ? `on ${f.parentTitle}` : ""].filter(Boolean).join(" · ") });
        }
      }
      if (!looked.length) return none(name, a, "Nothing that search can read was allowed in Settings > A.I. Models.");
      hits.sort((x, y) => y.score - x.score);
      const seen = new Set<string>();
      const uniq = hits.filter((h) => { const k = h.ref.title + h.ref.href; if (seen.has(k)) return false; seen.add(k); return true; });
      if (!uniq.length) return none(name, a, `Nothing matches "${plain(text, 60)}" in your ${looked.join(", ")}.`);
      return result(name, a, `Matches for "${plain(text, 60)}" in your ${looked.join(", ")}, best first`, uniq.map((h) => h.ref));
    }
  }
  return none(name, a, "That tool isn't available.");
}
