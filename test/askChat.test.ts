// Ask A.I. as a chat: whole conversations the way students talk ("that class", "it", "thanks", "what about bio"), checked
// turn by turn. The model here is a poor one on purpose: it picks the class list for everything, so these check that
// our own code gets the right lookup from the words and the chat so far.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/askChat.test.ts
import { generalQuestion, pickTools, resolveFollowUp, smallTalk, type AskTurn } from "../src/ask.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

const CLASSES = ["AP Human Geog A", "Algebra 2A", "English 101", "Hon Biology", "Spanish 2A"];
const TOOLS = ["list_classes", "find_assignments", "missing_work", "find_teachers", "recent_grades", "get_gpa", "class_summary", "open_item", "check_turnin", "what_it_takes", "what_if", "search_calendar", "find_events", "ask_back", "find_turnins", "upcoming_tests", "next_due", "find_files", "find_materials", "grade_breakdown", "list_tools", "available_permissions"];
// a poor model: whatever is asked, it reads the class list
const POOR = { async run() { return { choices: [{ message: { content: "", tool_calls: [{ function: { name: "list_classes", arguments: "{}" } }] } }] }; } };
const box: any = {
  names: TOOLS,
  specs: TOOLS.map((n) => ({ type: "function", function: { name: n, description: n, parameters: { type: "object", properties: {} } } })),
  async context() { return { text: "", classes: CLASSES }; },
  async run() { return { head: "", items: [], more: 0, facts: [], step: { title: "", run: "", out: [] } }; },
};

type Turn = { say: string; a: string; expect?: { name: string; args?: Record<string, unknown> } | "small" | "general" };
/** Plays a chat: each turn is what the student says, what Ask A.I. answered, and what lookup the turn should run. */
async function chat(title: string, turns: Turn[]) {
  console.log(`\n${title}`);
  const history: AskTurn[] = [];
  for (const t of turns) {
    if (t.expect === "small") check(`"${t.say}": a friendly reply, nothing looked up`, !!smallTalk(t.say), true);
    else if (t.expect === "general") check(`"${t.say}": answered as a study question, nothing of the student's read`, [!smallTalk(t.say), generalQuestion(t.say)], [true, true]);
    else if (t.expect) {
      check(`"${t.say}": not small talk or a study question`, [!!smallTalk(t.say), generalQuestion(t.say)], [false, false]);
      const r = await pickTools(POOR as any, t.say, history, Date.UTC(2026, 11, 9, 18), box);
      const c = r?.calls?.[0];
      const got = c ? { name: c.name, ...(t.expect.args ? { args: Object.fromEntries(Object.keys(t.expect.args).map((k) => [k, c.args[k]])) } : {}) } : null;
      check(`"${t.say}" → ${t.expect.name}${t.expect.args ? " " + JSON.stringify(t.expect.args) : ""}`, got, t.expect);
    }
    history.push({ q: t.say, a: t.a });
  }
}

await chat("grades, then that class's work, then thanks (the chat from the screenshots)", [
  { say: "what is my grade in each class", a: "Your classes: AP Human Geog A B, Algebra 2A A, English 101 A-, Hon Biology A, Spanish 2A A+.", expect: { name: "list_classes" } },
  { say: "what about in my ap class only", a: "You have a B (85.26%) in AP Human Geog A for the whole course.", expect: { name: "list_classes", args: { class: "AP Human Geog A" } } },
  { say: "what assignments are due in that class", a: "Due from today on in AP Human Geog A: Unit 4 Essay.", expect: { name: "find_assignments", args: { class: "AP Human Geog A", due: "upcoming" } } },
  { say: "thanks ig", a: "You're welcome!", expect: "small" },
]);

await chat("asked back, then answered in a few words", [
  { say: "what is my ap grade", a: "You have a B (85.26%) in AP Human Geog A.", expect: { name: "list_classes" } },
  { say: "what assignments do I have in that class tho", a: "Which assignments in AP Human Geog A do you want to know about?", expect: { name: "find_assignments", args: { class: "AP Human Geog A" } } },
  { say: "like all of them", a: "Assignments in AP Human Geog A…", expect: { name: "find_assignments", args: { class: "AP Human Geog A" } } },
]);

await chat("hopping between classes without naming the thing again", [
  { say: "what homework do I have in bio", a: "Homework in Hon Biology: Cell worksheet.", expect: { name: "find_assignments", args: { class: "Hon Biology", kind: "homework" } } },
  { say: "what about spanish", a: "Homework in Spanish 2A: Vocab 5.", expect: { name: "find_assignments", args: { class: "Spanish 2A" } } },
  { say: "and english?", a: "Homework in English 101: Reading log.", expect: { name: "find_assignments", args: { class: "English 101" } } },
]);

await chat("missing work, teachers, GPA", [
  { say: "am I missing anything", a: "2 missing: Lab 3, Reading Check.", expect: { name: "missing_work" } },
  { say: "who are my teachers", a: "Ms. Rivera (Algebra 2A)…", expect: { name: "find_teachers" } },
  { say: "whats my gpa", a: "Your GPA is 3.82.", expect: { name: "get_gpa" } },
  { say: "cool", a: "Okay!", expect: "small" },
]);

await chat("grade math in a class, then a what-if on it", [
  { say: "what do I need on the final to get an A in algebra", a: "You need 88% on the final in Algebra 2A.", expect: { name: "what_it_takes", args: { class: "Algebra 2A", target: "A" } } },
  { say: "what if I get an 80 on it", a: "With 80% your grade would be 91.2%.", expect: { name: "what_if", args: { class: "Algebra 2A", score: "80" } } },
]);

await chat("study help mixed into the chat", [
  { say: "hi", a: "Hi!", expect: "small" },
  { say: "what is photosynthesis", a: "Photosynthesis is…", expect: "general" },
  { say: "quiz me on the french revolution", a: "Question 1…", expect: "general" },
  { say: "make flashcards for my bio test", a: "Card 1…", expect: "general" },
  { say: "whats due tomorrow", a: "Due tomorrow: Proyecto.", expect: { name: "find_assignments", args: { due: "tomorrow" } } },
  { say: "bye", a: "Bye!", expect: "small" },
]);

await chat("pointing back at a class by 'it' and 'there'", [
  { say: "how am I doing in hon biology", a: "You have an A (94%) in Hon Biology.", expect: { name: "class_summary", args: { class: "Hon Biology" } } },
  { say: "what tests are coming up in it", a: "Unit 5 Test (Fri).", expect: { name: "find_assignments", args: { class: "Hon Biology", kind: "test" } } },
]);

await chat("one assignment from a list, by 'it' and 'the first one'", [
  { say: "whats due this week", a: "Due in the next 7 days (2):\nUnit 4 Essay (AP Human Geog A · Due Fri)\nLab 5 (Hon Biology · Due Sat)", expect: { name: "find_assignments", args: { due: "this_week" } } },
  { say: "what's the first one about", a: "Unit 4 Essay asks you to…", expect: { name: "open_item", args: { name: "Unit 4 Essay" } } },
  { say: "did I turn in the second one", a: "Not yet.", expect: { name: "check_turnin", args: { name: "Lab 5" } } },
]);

await chat("best and worst, then the other way", [
  { say: "what's my lowest grade", a: "Lowest: Quiz 2, 60%.", expect: { name: "find_assignments", args: { sort: "lowest" } } },
  { say: "what about my best class", a: "Spanish 2A, A+.", expect: { name: "list_classes", args: { sort: "grade_highest" } } },
]);

await chat("days off and the calendar", [
  { say: "when is winter break", a: "Winter break is Dec 21 to Jan 4.", expect: { name: "search_calendar", args: { type: "day_off" } } },
  { say: "is there school on monday", a: "Yes.", expect: { name: "search_calendar", args: { date: "monday" } } },
]);

await chat("teachers and their email", [
  { say: "what's my spanish teacher's email", a: "Sr. Diaz: diaz@school.org", expect: { name: "find_teachers", args: { class: "Spanish 2A", with_email: true } } },
]);

await chat("a class the student isn't in", [
  { say: "what's my grade in chemistry", a: "You're not in a Chemistry class.", expect: { name: "ask_back" } },
]);

console.log("\nfollow-ups read the way a person would");
check("'that class' after one class was named", resolveFollowUp("what's due in that class", [{ q: "my grade in algebra", a: "You have an A in Algebra 2A." }], CLASSES), "what's due in Algebra 2A");
check("nothing to point back to: left alone", resolveFollowUp("what's due in that class", [], CLASSES), "what's due in that class");
check("the newest turn that names a class wins", resolveFollowUp("what's due there", [{ q: "bio grade", a: "A in Hon Biology." }, { q: "spanish grade", a: "A+ in Spanish 2A." }], CLASSES).includes("Spanish 2A"), true);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
