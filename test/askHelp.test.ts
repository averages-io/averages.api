// Ask A.I.'s answers about the app itself (src/askHelp.ts): the right topic for a question, never a question about the
// student's own work or a school subject, and given as written with no model call.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/askHelp.test.ts
import { TOPICS, appHelp } from "../src/askHelp.ts";
import { ask, generalQuestion, memoryCounter } from "../src/ask.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
const id = (s: string, h: { q: string }[] = []) => appHelp(s, h)?.id ?? null;

console.log("the right topic");
const ASKED: Record<string, string[]> = {
"cancel-plus":["how do I cancel plus","cancel my subscription","can I unsubscribe"],
    refund:["can I get a refund","why was I charged twice"],
  plus:["how much is averages plus","what do I get with plus","what does plus include","is averages free","is this app free","how much does the app cost","how do I get plus"],
  "ask-limit":["how many questions can I ask you a day","what's my daily limit","how many neurons do I have left"],"ask-history":["where are my old chats","can you save our chats","how do I turn on chat history"],
  "ask-privacy":["do you save my questions","do you store my grades","does averages sell my data"],"ask-wrong":["are you always right","can I trust you"],agent:["how do I use my own ai agent"],
  windowed:["how do I switch to windowed","how do I get back to fullscreen","what's the difference between fullscreen and windowed"],potato:["what is potato mode","why is the app so slow"],
  dark:["how do I turn on dark mode","is there a dark mode","how do I change the accent color","change the theme"],"hide-grades":["how do I hide my grades"],decimals:["how do I turn off decimals on my grades"],
  timezone:["how do I change my time zone"],language:["how do I change the language","can I use the app in spanish"],photo:["how do I change my profile picture","how do I change my pfp"],
  "course-order":["how do I reorder my classes"],"start-page":["how do I change the start page"],keyboard:["what are the keyboard shortcuts"],install:["how do I install the app","is there an app for averages","is there a phone app"],
  notifications:["how do I turn on notifications","why am I not getting notifications","can you notify me when I get a new grade"],"calendar-sync":["how do I add my due dates to google calendar","can I sync my calendar"],
  "file-type":["why is excel not offered as a file type","why can't I turn in my design as a pdf"],disconnect:["how do I disconnect canva"],"turn-in-drive":["how do I turn in a google doc","can I turn in something from canva"],
  connect:["how do I connect google drive","connect canva"],"turn-in":["how do I turn in an assignment","how do I submit my work","can I turn in work here"],
  projected:["what is a projected grade","how do projected grades work"],"gpa-how":["how is my gpa calculated","how do I change the gpa scale"],"report-card":["how do I print my report card","can I get a pdf of my grades"],
  "what-if-tool":["where is the what if calculator"],"missing-means":["what does missing mean","why does it say missing when I turned it in"],different:["why is my grade different from schoology","why doesn't averages match powerschool"],
  sync:["how often does it sync","why isn't the app updating"],"delete-account":["how do I delete my account"],"download-data":["how do I download my data"],incognito:["what is incognito mode"],
  devices:["do my settings sync to other devices"],privacy:["is averages safe","who can see my grades","can averages see my password"],"sign-out":["how do I sign out","how do I log out everywhere"],
  school:["can my friend's school use averages","which schools are supported"],"message-teacher":["how do I message my teacher"],contact:["how do I report a bug","how do I contact support"],unknown:["who made averages.io","why does the app have a mascot"]};
for (const [k, qs] of Object.entries(ASKED)) check(k, qs.map((s) => id(s)), qs.map(() => k));

console.log("\nnot about the app: left to the lookups and the study helper");
const NOT = ["how do I get plus or minus signs right in algebra",
  "what is a decimal",
  "how do I convert a decimal to a fraction",
  "what does missing mean in statistics",
  "what am I missing in chem",
  "can I hide my work on the test",
  "how do I turn in the lab",
  "how do I turn in the essay for English",
  "why is my grade in chem so low",
  "what's my gpa",
  "what gpa do I need",
  "how do I calculate my gpa if I get a B",
  "is my essay due today",
  "what language class do I have",
  "how do I change my essay topic",
  "what's the light theme in Gatsby",
  "what is the theme of the book",
  "how do i add fractions",
  "what classes have the lowest grade",
  "can you sort my classes by grade",
  "what app do we use in chem",
  "when is the app project due",
  "what are my averages",
  "how do averages work",
  "are my averages good",
  "what did my teacher say about google docs",
  "do i have a google drive draft for my essay",
  "what files do I have in my google drive",
  "what's on my calendar",
  "add this quiz to my calendar",
  "when does school start",
  "what does the lab report need",
  "how do I delete a comment on my google doc",
  "what does windows mean in the story",
  "do I have any new notifications",
  "remind me about the essay",
  "what time zones are there in the us",
  "is there an app for flashcards",
  "how do I print a pdf",
  "what is a report card",
  "can you download my lab file",
  "who made the constitution",
  "how do I log out of canvas",
  "is potato a vegetable",
  "how does a potato battery work",
  "what is privacy",
  "how do I connect circuits",
  "how do I link the two ideas",
  "can you save this",
  "do you know my grades",
  "can you share my grades with my mom",
  "my teacher is wrong",
  "how do I install python",
  "how do I sync my knowledge",
  "what's the predicted grade for my chem class",
  "what's my projected grade in chem",
  "can you turn in my essay",
  "can you message my teacher",
  "what is the neuron",
  "how do neurons work",
  "how many neurons are in the brain",
  "how does the light mode of a wave work",
  "why is the night theme used in Romeo and Juliet"];
check("none of them", NOT.filter((s) => id(s)), []);

console.log("\nthe answers");
check("every topic asked about here", TOPICS.filter((t) => !ASKED[t.id]).map((t) => t.id), ["clock"]);
check("one id each", new Set(TOPICS.map((t) => t.id)).size, TOPICS.length);
check("links go to Averages only", TOPICS.filter((t) => !/^https:\/\/(?:app\.)?averages\.io\//.test(t.to.href)).map((t) => t.id), []);
check("'how do I turn it off' after an app answer", id("how do I turn it off?", [{ q: "what is potato mode" }]), "potato");
check("...but not after another kind", id("where is it?", [{ q: "when is the chem lab due" }]), null);

const body = (question: string, lang = "en") => ({ question, rows: [], useMessages: false, lang, perms: [], history: [] }) as any;
{
  let calls = 0;
  const AI: any = { async run() { calls++; return { response: "Tap the gear." }; } };
  const r: any = await ask({ ai: AI, counter: memoryCounter() }, "u1", body("how do I turn on dark mode?"), []);
  check("as written, no model call", [r.parts.map((p: any) => p.text), r.parts[0].sources[0].href, calls], [TOPICS.find((t) => t.id === "dark")!.say, "https://app.averages.io/settings?section=appearance", 0]);
  const u: any = await ask({ ai: AI, counter: memoryCounter() }, "u1", body("who made averages.io"), []);
  check("not covered: says so, with the Support Hub", [/rather not guess/.test(u.parts[0].text), u.parts[0].sources[0].href, calls], [true, "https://averages.io/support", 0]);
}
{
  const say = TOPICS.find((t) => t.id === "hide-grades")!.say;
  const good: any = { async run() { return { response: "Activa **Hide grades until tapped** en **Settings > Appearance**." }; } };
  const g: any = await ask({ ai: good, counter: memoryCounter() }, "u1", body("how do I hide my grades", "es"), []);
  check("another language: the model's translation", g.parts[0].text, "Activa **Hide grades until tapped** en **Settings > Appearance**.");
  const bad: any = { async run() { return { response: "Pulsa 47 veces.\nY otra cosa." }; } };
  const b: any = await ask({ ai: bad, counter: memoryCounter() }, "u1", body("how do I hide my grades", "es"), []);
  check("...or the English when it doesn't hold up", b.parts.map((p: any) => p.text), say);
  const down: any = { async run() { throw new Error("down"); } };
  const d: any = await ask({ ai: down, counter: memoryCounter() }, "u1", body("how do I hide my grades", "es"), []);
  check("...or when the model is down", d.parts.map((p: any) => p.text), say);
}
check("study questions still go to the study helper", ["what is photosynthesis", "how do I factor a quadratic"].map((s) => [id(s), generalQuestion(s)]), [[null, true], [null, true]]);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
