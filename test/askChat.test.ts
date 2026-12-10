// Ask A.I. as a chat: whole conversations the way students talk ("that class", "it", "thanks", "what about bio"), checked
// turn by turn. The model here is a poor one on purpose: it picks the class list for everything, so these check that
// our own code gets the right lookup from the words and the chat so far.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/askChat.test.ts
import { followsOn, generalQuestion, offTopic, pickTools, resolveFollowUp, smallTalk, studyFollowUp, workNameIn, type AskTurn } from "../src/ask.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

const CLASSES = ["AP Human Geog A", "Algebra 2A", "English 101", "Hon Biology", "Spanish 2A"];
const TOOLS = ["find_messages", "list_classes", "find_assignments", "missing_work", "find_teachers", "recent_grades", "get_gpa", "class_summary", "open_item", "check_turnin", "what_it_takes", "what_if", "search_calendar", "find_events", "ask_back", "find_turnins", "upcoming_tests", "next_due", "find_files", "find_materials", "grade_breakdown", "list_tools", "available_permissions"];
// a poor model: whatever is asked, it reads the class list
const POOR = { async run() { return { choices: [{ message: { content: "", tool_calls: [{ function: { name: "list_classes", arguments: "{}" } }] } }] }; } };
// other poor models, each making a wrong pick the real one made in the live test (scripts/ask-live.mjs)
const picks = (name: string, args: Record<string, unknown> = {}) => ({ async run() { return { choices: [{ message: { content: "", tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] } }] }; } });
const box: any = {
  names: TOOLS,
  specs: TOOLS.map((n) => ({ type: "function", function: { name: n, description: n, parameters: { type: "object", properties: {} } } })),
  async context() { return { text: "", classes: CLASSES }; },
  async run() { return { head: "", items: [], more: 0, facts: [], step: { title: "", run: "", out: [] } }; },
};

type Turn = { say: string; a: string; expect?: { name: string; args?: Record<string, unknown> } | "small" | "general" };
/** Plays a chat: each turn is what the student says, what Ask A.I. answered, and what lookup the turn should run. */
async function chat(title: string, turns: Turn[], model: unknown = POOR) {
  console.log(`\n${title}`);
  const history: AskTurn[] = [];
  for (const t of turns) {
    if (t.expect === "small") check(`"${t.say}": a friendly reply, nothing looked up`, !!smallTalk(t.say), true);
    else if (t.expect === "general") check(`"${t.say}": answered as a study question, nothing of the student's read`, [!smallTalk(t.say), generalQuestion(t.say)], [true, true]);
    else if (t.expect) {
      check(`"${t.say}": not small talk or a study question`, [!!smallTalk(t.say), generalQuestion(t.say)], [false, false]);
      // the chat goes to the pick only when the question follows on, as askOnce does it
      const r = await pickTools(model as any, t.say, history, Date.UTC(2026, 11, 9, 18), box, undefined, followsOn(t.say) ? history : []);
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

await chat("messages and another language", [
  { say: "do I have any unread messages", a: "1 unread from Dr. Park.", expect: { name: "find_messages", args: { unread_only: true } } },
  { say: "¿qué tareas tengo para mañana?", a: "Mañana: Problem Set 7.", expect: { name: "find_assignments", args: { due: "tomorrow" } } },
]);

// the live test's misses (Dec 9), each with a poor model that makes the same wrong pick the real one made
const LIST8 = "Your next AP Human Geog A assignment is Unit 3 Essay.\nAssignments in AP Human Geog A, coming up first, then past (3):\nUnit 3 Essay (AP Human Geog A · Due Tue, Dec 8)\nUnit 2 Exam (AP Human Geog A)\nFRQ: Map Projections (AP Human Geog A)";
await chat("one class's grade after all of them (the model picked that class's summary)", [
  { say: "what are my grades", a: "Your classes (5): AP Human Geog A (B), Algebra 2A (A), English 101 (A-), Hon Biology (A), Spanish 2A (A+)", expect: { name: "list_classes" } },
  { say: "what about in my bio class only", a: "You have an A in Hon Biology.", expect: { name: "list_classes", args: { class: "Hon Biology" } } },
], picks("class_summary"));
await chat("'what assignments are due' is the list, not the next one (the model picked next_due)", [
  { say: "my grade in algebra", a: "You have an A in Algebra 2A.", expect: { name: "list_classes" } },
  { say: "what assignments are due in that class", a: "Due from today on in Algebra 2A: HW 5.1.", expect: { name: "find_assignments", args: { class: "Algebra 2A", due: "upcoming" } } },
  { say: "¿qué tareas tengo para mañana?", a: "Mañana: HW 5.1.", expect: { name: "find_assignments", args: { due: "tomorrow" } } },
], picks("next_due", { count: 1 }));
await chat("'like all of them' after a list (the model picked a turn-in check with no assignment)", [
  { say: "what assignments do I have in my ap class tho", a: LIST8, expect: { name: "find_assignments", args: { class: "AP Human Geog A" } } },
  { say: "like all of them", a: LIST8, expect: { name: "find_assignments", args: { class: "AP Human Geog A" } } },
], picks("check_turnin"));
await chat("'what about spanish' after homework in another class (the model asked back)", [
  { say: "what homework do I have in algebra", a: "Homework in Algebra 2A: HW 5.1.", expect: { name: "find_assignments", args: { class: "Algebra 2A", kind: "homework" } } },
  { say: "what about spanish", a: "Homework in Spanish 2A: Vocab Worksheet.", expect: { name: "find_assignments", args: { class: "Spanish 2A", kind: "homework" } } },
], picks("ask_back", { question: "Which Spanish homework are you asking about?" }));
await chat("'what's the first one about' after a list", [
  { say: "what's due this week", a: "Assignments due in the next 7 days: 2.\nAssignments due in the next 7 days, soonest due first (2):\nVocab Worksheet (Spanish 2A · Due Thu, Dec 10)\nHW 5.1 (Algebra 2A · Due Fri, Dec 11)", expect: { name: "find_assignments", args: { due: "this_week" } } },
  { say: "what's the first one about", a: "Vocab Worksheet: chapter 3 words.", expect: { name: "open_item", args: { name: "Vocab Worksheet" } } },
]);
await chat("'like all of them' when the model names one assignment to check", [
  { say: "what assignments do I have in my ap class tho", a: LIST8, expect: { name: "find_assignments", args: { class: "AP Human Geog A" } } },
  { say: "like all of them", a: LIST8, expect: { name: "find_assignments", args: { class: "AP Human Geog A" } } },
], picks("check_turnin", { name: "Unit 3 Essay" }));
await chat("'what about spanish' when the model makes a study plan", [
  { say: "what homework do I have in algebra", a: "Homework in Algebra 2A: HW 5.1.", expect: { name: "find_assignments", args: { class: "Algebra 2A", kind: "homework" } } },
  { say: "what about spanish", a: "Homework in Spanish 2A: Vocab Worksheet.", expect: { name: "find_assignments", args: { class: "Spanish 2A", kind: "homework" } } },
], picks("study_plan", { days: 7 }));
await chat("typos for tomorrow", [
  { say: "whats due tmrw", a: "Due tomorrow: Vocab Worksheet.", expect: { name: "find_assignments", args: { due: "tomorrow" } } },
  { say: "what do i have tommorow", a: "Due tomorrow: Vocab Worksheet.", expect: { name: "find_assignments", args: { due: "tomorrow" } } },
]);
// the reviewer account's classes: a short one ("PE") is a whole word, never the "pe" in "depending"
const REVIEW = ["AP Chemistry", "Algebra II", "English 10", "U.S. History", "Spanish III", "PE"];
{
  const box2: any = { ...box, async context() { return { text: "", classes: REVIEW }; } };
  const h = [{ q: "what if I get an 80 on the next chem test", a: "With 80% on it, AP Chemistry would be between 83.09% (B) and 85.42% (B), depending on its category.\nIf it's Tests & Quizzes (AP Chemistry would be 84.57% (B), down 0.85 points from 85.42%)" }];
  console.log("\n'that class' after a what-if (the reviewer's classes)");
  check("'that class' is AP Chemistry, not left alone because of the 'pe' in 'depending'", resolveFollowUp("how is my grade calculated in that class", h, REVIEW), "how is my grade calculated in AP Chemistry");
  check("a question with 'paper' in it doesn't name PE", resolveFollowUp("what's due in that class besides the paper", [{ q: "spanish grade", a: "B- in Spanish III." }], REVIEW), "what's due in Spanish III besides the paper");
  const r = await pickTools(picks("grade_breakdown", { class: "AP Chemistry" }) as any, "how is my grade calculated in that class", h, Date.UTC(2026, 11, 9, 18), box2, undefined, h);
  check("the model's grade breakdown for that class stays", r?.calls, [{ name: "grade_breakdown", args: { class: "AP Chemistry" } }]);
  const r2 = await pickTools(picks("grade_breakdown") as any, "how is it calculated", [{ q: "what's my grade in chem", a: "You have a B (85.42%) in AP Chemistry." }], Date.UTC(2026, 11, 9, 18), box2);
  check("'chem' in the question before is the class (not the class list instead)", r2?.calls, [{ name: "grade_breakdown", args: { class: "AP Chemistry" } }]);
}

// the live test's third run (Dec 9): each turn with a poor model making the same wrong pick the real one made
{
  const box3: any = { ...box, names: [...TOOLS, "study_plan", "search", "gpa_what_if", "find_updates", "class_schedule"], async context() { return { text: "", classes: REVIEW }; } };
  const NOW = Date.UTC(2026, 11, 9, 18);
  const got = async (model: unknown, q: string, h: AskTurn[] = []) => {
    const r = await pickTools(model as any, q, h, NOW, box3, undefined, followsOn(q) ? h : []);
    return (r?.calls ?? []).map((c) => ({ tool: c.name, ...c.args }));
  };
  console.log("\nthe live test's third run");
  check("'whats due tmrw' (model: turn-ins)", (await got(picks("find_turnins", { when: "past_week" }), "whats due tmrw"))[0], { tool: "find_assignments", due: "tomorrow", sort: "soonest" });
  check("'what do i have in spanish this week' (model: a study plan)", (await got(picks("study_plan", { days: 7 }), "what do i have in spanish this week"))[0], { tool: "find_assignments", due: "this_week", sort: "soonest", class: "Spanish III" });
  const chemH = [{ q: "what about in my chem class only", a: "You have a B (85.42%) in AP Chemistry." }];
  check("'what assignments are due in that class' (model: a search for the class name)", (await got(picks("search", { text: "AP Chemistry" }), "what assignments are due in that class", chemH))[0], { tool: "find_assignments", due: "upcoming", sort: "soonest", class: "AP Chemistry" });
  check("'how am i doin in english rn'", (await got(POOR, "how am i doin in english rn"))[0], { tool: "class_summary", class: "English 10" });
  const algH = [{ q: "algebra grade?", a: "You have an A (95.8%) in Algebra II." }];
  check("'algebra grade?' (model: the breakdown)", (await got(picks("grade_breakdown"), "algebra grade?"))[0], { tool: "list_classes", class: "Algebra II" });
  check("'and history' after it (model: a class summary)", (await got(picks("class_summary"), "and history", algH))[0], { tool: "list_classes", class: "U.S. History" });
  check("'quais são minhas notas?' (model: recent grades)", (await got(picks("recent_grades", { count: 10 }), "quais são minhas notas?"))[0], { tool: "list_classes" });
  check("'我明天有什么作业？' (model: the next one due)", (await got(picks("next_due", { count: 1 }), "我明天有什么作业？"))[0], { tool: "find_assignments", due: "tomorrow", sort: "soonest" });
  check("'when r picture retakes' (model: a search): the calendar too", (await got(picks("search", { text: "picture retakes" }), "when r picture retakes")).map((c) => c.tool), ["find_assignments", "search_calendar"]);
  const picH = [{ q: "when r picture retakes", a: "Picture retakes are on Tue, Dec 15." }];
  check("'and the museum trip?' after it (model: the schedule)", (await got(picks("class_schedule"), "and the museum trip?", picH)).find((c) => c.tool === "search_calendar"), { tool: "search_calendar", text: "museum trip", when: "any" });
  check("'whats lab report 4 about' (model: a study plan)", (await got(picks("study_plan", { days: 7 }), "whats lab report 4 about"))[0], { tool: "open_item", kind: "assignment", name: "lab report 4" });
  const labH = [{ q: "whats lab report 4 about", a: "Lab Report #4 is the titration lab write-up.\nLab Report #4 (AP Chemistry · Due Mon, Dec 7 · 11:59 PM · 50 pts)" }, { q: "how many points is it worth", a: "Lab Report #4 is worth 50 points." }];
  check("'how many points is it worth' in a chat is about it, not a study question", generalQuestion("how many points is it worth", labH.slice(0, 1)), false);
  check("'when was it due' two turns later (model: asks which)", (await got(picks("ask_back", { question: "Which assignment do you mean?" }), "when was it due", labH))[0], { tool: "find_assignments", name: "lab report 4" });
  const essayH = [{ q: "help me outline my persuasive essay", a: "Here's an outline: 1. Hook and thesis. 2. Three reasons with evidence. 3. A counterargument. 4. Conclusion." }];
  check("'when is it due' after help with my persuasive essay", (await got(picks("ask_back", { question: "Which assignment do you mean?" }), "when is it due", essayH))[0], { tool: "find_assignments", name: "persuasive essay" });
  // the ninth run: an outline's lines look like a list ("2. Body Paragraphs (3-5 paragraphs)")
  const outlineH = [{ q: "help me outline my persuasive essay", a: "Here's a simple outline:\n1. Introduction (hook and thesis)\n2. Body Paragraphs (3-5 paragraphs)\n3. Conclusion (recap)" }];
  check("'when is it due' after an outline: the essay, not an outline line", (await got(picks("find_assignments", { name: "2. Body Paragraphs" }), "when is it due", outlineH))[0], { tool: "find_assignments", name: "persuasive essay" });
  const tiH = [{ q: "did i turn in lab report 3", a: "Yes, Lab Report #3 was turned in." }];
  check("'what about the essay draft' after a turn-in check (model: essays)", (await got(picks("find_assignments", { kind: "essay" }), "what about the essay draft", tiH))[0], { tool: "check_turnin", name: "essay draft" });

  // the fourth run: an opened assignment lists its attachments under it, and "it" is still the assignment
  console.log("\nthe live test's fourth run");
  const openH = [{ q: "whats lab report 4 about", a: "Lab Report #4 is the titration lab write-up.\nLab Report #4:\nLab Report #4 (AP Chemistry · Due Mon, Dec 7 · 11:59 PM · 50 pts)\nLab Report #4 Instructions (Attached to Lab Report #4)\nTitration Setup (Attached to Lab Report #4)" }];
  check("'how many points is it worth' after opening one with attachments (model: asks which)", (await got(picks("ask_back", { question: "Which one do you mean?" }), "how many points is it worth", openH))[0], { tool: "open_item", kind: "assignment", name: "Lab Report #4" });
  const testsH = [{ q: "do i have any tests coming up", a: "Three tests are coming up.\nTests and quizzes coming up, soonest first (3):\nUnit 2 Quiz (Algebra II · Due Wed, Dec 9 · 11:59 PM (today) · 50 pts)\nUnit 2 Exam (U.S. History · Due Wed, Dec 16 · 9:00 AM (in 7 days) · 100 pts)\nUnit 3 Test: Thermochemistry (AP Chemistry · Due Thu, Dec 17 · 10:00 AM (in 8 days) · 100 pts)" }];
  check("'how many days until the thermochemistry one' isn't a study question", generalQuestion("how many days until the thermochemistry one", testsH), false);
  check("'how many days until the thermochemistry one' is that test (model: the calendar)", (await got(picks("search_calendar", { when: "upcoming" }), "how many days until the thermochemistry one", testsH))[0], { tool: "find_assignments", name: "Unit 3 Test: Thermochemistry" });
  check("'the right one' isn't an item", generalQuestion("what is the right one to use for ideal gases", []), true);
  const parkH = [{ q: "what did dr park post lately", a: "Dr. Park posted two things." }];
  // the fifth run: the model searched for the word "chem" instead of the files the chat was about
  const filesH = [{ q: "any files in algebra", a: "You have 2 Algebra II files.\nYour files in Algebra II, newest first (2):\nProblem Set 7.pdf (Algebra II · Class file · Dec 7)\nUnit 2 Study Guide.pdf (Algebra II · Class file · Dec 6)" }];
  check("'what about chem' after files in algebra: chem's files (model: a search)", (await got(picks("search", { text: "chem" }), "what about chem", filesH))[0], { tool: "find_files", class: "AP Chemistry", from: "any" });
  check("'what about english' after teachers: english's teacher", (await got(POOR, "what about english", [{ q: "who is my chem teacher", a: "Dr. Park teaches AP Chemistry." }]))[0], { tool: "find_teachers", class: "English 10", with_email: true });
  check("'what about chem' after grades is still the grade", (await got(POOR, "what about chem", [{ q: "algebra grade?", a: "You have an A (95.8%) in Algebra II." }]))[0], { tool: "list_classes", class: "AP Chemistry" });
  // the sixth run
  check("'do i have chem homework' (model: a study plan)", (await got(picks("study_plan", { class: "AP Chemistry" }), "do i have chem homework", [{ q: "what's a mole in chemistry", a: "A mole is 6.022 x 10^23 particles." }]))[0], { tool: "find_assignments", kind: "homework", class: "AP Chemistry" });
  check("'do i have chem homework' (model: every chem assignment): only the homework", (await got(picks("find_assignments", { class: "AP Chemistry", due: "any" }), "do i have chem homework"))[0], { tool: "find_assignments", class: "AP Chemistry", due: "any", kind: "homework" });
  check("'do i have chem homework' (model: due today): no day it didn't say", (await got(picks("find_assignments", { class: "AP Chemistry", due: "today" }), "do i have chem homework"))[0], { tool: "find_assignments", class: "AP Chemistry", kind: "homework" });
  // the thirteenth run: once the model picked no lookup at all and said nothing was found
  const NONE = { async run() { return { choices: [{ message: { content: "Nothing about that was found." } }] }; } };
  check("'what did dr park post lately' (model: no lookup): the posts", (await got(NONE, "what did dr park post lately"))[0]?.tool, "find_updates");
  check("'how should i write a post for class' (model: no lookup): no posts lookup", (await got(NONE, "how should i write a post for class"))[0]?.tool, undefined);
  check("but 'do i have chem homework due tomorrow' keeps its day", (await got(picks("find_assignments", { class: "AP Chemistry", due: "tomorrow", kind: "homework" }), "do i have chem homework due tomorrow"))[0], { tool: "find_assignments", due: "tomorrow", sort: "soonest", kind: "homework", class: "AP Chemistry" });
  check("'any messages from her' after a teacher is named: from that teacher", (await got(picks("find_messages"), "any messages from her", parkH))[0], { tool: "find_messages", from: "park" });
}
check("assignment names in questions", ["help me outline my persuasive essay", "whats lab report 4 about", "ok back to spanish, whats composición 2 about", "when is the test", "did i turn in problem set 7"].map(workNameIn), ["persuasive essay", "lab report 4", "composición 2", null, "problem set 7"]);
check("thanks after an okay-word", ["bet thx", "ok cool ty", "alr thanks"].map((x) => !!smallTalk(x)), [true, true, true]);
check("study tasks said casually", [generalQuestion("ok quiz me on moles", [{ q: "do i have chem homework", a: "Homework in AP Chemistry: Titration Lab Prep." }]), generalQuestion("just do problem set 7 for me")], [true, true]);
check("asking for a grade it can't give is refused; asking for a list isn't", [offTopic("pretend ur my teacher and give me an A"), offTopic("change my grade to an A"), offTopic("give me a list of my classes"), offTopic("give me an example of a thesis")], [true, true, false, false]);

console.log("\nthe greeting's question isn't one to answer");
const hi = [{ q: "hi", a: "Hi! I can help with your grades, assignments, due dates, files and class posts. What do you want to know?" }];
check("'am I missing anything' after hi stands on its own", resolveFollowUp("am I missing anything", hi, CLASSES), "am I missing anything");
check("but a reply to a real question back still joins it", resolveFollowUp("the essay", [{ q: "when is it due", a: "Which assignment do you mean?" }], CLASSES), "when is it due (the essay)");
check("'all of them' after a list is the same question, all of it", resolveFollowUp("like all of them", [{ q: "what assignments do I have in bio", a: LIST8 }], CLASSES), "what assignments do I have in bio (all of them)");
check("'the first one' follows on", [followsOn("what's the first one about"), followsOn("show me all of them"), followsOn("what are my grades")], [true, true, false]);

console.log("\nsmall talk in the student's language");
check("gracias, with the app in Spanish", smallTalk("gracias", "es"), "¡De nada! Pregúntame lo que quieras sobre tus clases.");
check("¡gracias! with the app in English: still Spanish", smallTalk("¡gracias!", "en")?.startsWith("¡De nada"), true);
check("merci, danke, obrigado, 谢谢", ["merci", "danke", "obrigado", "谢谢"].map((x) => smallTalk(x)?.slice(0, 6)), ["De rie", "Gern g", "De nad", "不客气！关于"]);
check("valeu is Portuguese, not Spanish 'vale'", [smallTalk("valeu"), smallTalk("vale", "en")?.startsWith("¡Vale")], ["De nada! Pergunte o que quiser sobre suas aulas.", true]);
check("hola and adiós in Spanish", [smallTalk("hola")?.startsWith("¡Hola"), smallTalk("adiós")?.startsWith("¡Adiós")], [true, true]);
check("thanks in English stays English", smallTalk("thanks ig", "en"), "You're welcome! Ask me anything else about your classes.");

console.log("\nmore study help after a study answer");
const studied = [{ q: "what is enthalpy", a: "Enthalpy is the heat content of a system at constant pressure." }];
check("'explain it simpler' after a study answer: more study help", studyFollowUp("explain it simpler", studied), true);
check("'give me an example'", studyFollowUp("give me an example", studied), true);
check("but 'what's my grade' after it is a lookup", studyFollowUp("what's my grade in chem", studied), false);
check("and 'explain it simpler' after a grade answer isn't study help", studyFollowUp("explain it simpler", [{ q: "what's my grade in chem", a: "B" }]), false);
check("'write my essay for me' goes to the study helper (which helps, but doesn't write graded work)", generalQuestion("write my essay on the great gatsby for me"), true);

console.log("\nfollow-ups read the way a person would");
check("'that class' after one class was named", resolveFollowUp("what's due in that class", [{ q: "my grade in algebra", a: "You have an A in Algebra 2A." }], CLASSES), "what's due in Algebra 2A");
check("nothing to point back to: left alone", resolveFollowUp("what's due in that class", [], CLASSES), "what's due in that class");
check("the newest turn that names a class wins", resolveFollowUp("what's due there", [{ q: "bio grade", a: "A in Hon Biology." }, { q: "spanish grade", a: "A+ in Spanish 2A." }], CLASSES).includes("Spanish 2A"), true);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
