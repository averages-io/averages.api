// Advanced translation's server fallback: POST /translate (src/translate.ts), Workers AI faked here.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/translate.test.ts
import worker from "../src/index.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { checkTranslateBody, plausible, readAnswer, translateAll, MAX_TEXTS, TRANSLATE_MODEL } from "../src/translate.ts";
import { sealSession, SESSION_COOKIE } from "../src/session.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
globalThis.fetch = (async (input: RequestInfo | URL) => { throw new Error(`unexpected call: ${String(input)}`); }) as typeof fetch;

const calls: any[] = [];
// answers the way the model does: the numbered texts back as JSON
const AI = { async run(model: string, input: any) {
  calls.push({ model, input });
  const to = /into ([A-Za-z ]+): class names/.exec(input.messages[0].content)![1];
  const texts = JSON.parse(input.messages[1].content) as Record<string, string>;
  if (Object.values(texts).includes("boom")) throw new Error("model error");
  return { choices: [{ message: { content: "```json\n" + JSON.stringify(Object.fromEntries(Object.entries(texts).map(([n, t]) => [n, `[${to}] ${t}`]))) + "\n```" } }] };
} };
const SECRET = "translate-test-session-secret";
const ENV: any = { SESSION_SECRET: SECRET, AI, FEATURES_ON: "server-translate", SIGNIN_SCHOOLS: "district.schoology.com" };
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const cookieFor = async (uid: string, sd?: string) => `${SESSION_COOKIE}=${await sealSession({ token: "acc-token", tokenSecret: "acc-secret", key: "k", secret: "s", uid, ...(sd ? { sd } : {}) } as any, SECRET)}`;
async function call(json: unknown, cookie: string, env: any = ENV, origin = "https://app.averages.io") {
  resetRateLimits();
  const headers = new Headers({ "Content-Type": "application/json", Cookie: cookie, Origin: origin });
  const res = await worker.fetch(new Request("https://api.averages.io/translate", { method: "POST", headers, body: JSON.stringify(json) }), env, CTX);
  return { status: res.status, data: (await res.json().catch(() => null)) as any, cache: res.headers.get("Cache-Control") };
}

console.log("\nchecking the request");
check("good, English when from is left out", checkTranslateBody({ to: "es", texts: ["Unit 3 test"] }), { to: "es", texts: ["Unit 3 test"], from: ["en"] });
check("into English, from Spanish", checkTranslateBody({ to: "en", texts: ["Examen"], from: ["es"] }), { to: "en", texts: ["Examen"], from: ["es"] });
check("from must match the texts", checkTranslateBody({ to: "en", texts: ["a", "b"], from: ["es"] }), { error: "unknown_language" });
check("from must be a known language", checkTranslateBody({ to: "en", texts: ["a"], from: ["xx"] }), { error: "unknown_language" });
check("unknown language", checkTranslateBody({ to: "it", texts: ["x"] }), { error: "unknown_language" });
check("not a language code", checkTranslateBody({ to: "__proto__", texts: ["x"] }), { error: "unknown_language" });
check("no texts", checkTranslateBody({ to: "es", texts: [] }), { error: "no_texts" });
check("too many", checkTranslateBody({ to: "es", texts: Array(MAX_TEXTS + 1).fill("a") }), { error: "too_many_texts" });
check("not text", checkTranslateBody({ to: "es", texts: [5] }), { error: "invalid_text" });
check("one too long", checkTranslateBody({ to: "es", texts: ["a".repeat(2001)] }), { error: "text_too_long" });
check("too much in all", checkTranslateBody({ to: "es", texts: Array(13).fill("a".repeat(1000)) }), { error: "too_much_text" });

console.log("\ntranslating");
calls.length = 0;
check("in order, a blank one stays blank", await translateAll(AI, "fr", ["Lab report", "  ", "Quiz"]), ["[French] Lab report", "", "[French] Quiz"]);
check("one request, to Gemma, blanks not sent", [calls.length, calls[0].model, JSON.parse(calls[0].input.messages[1].content)], [1, TRANSLATE_MODEL, { 1: "Lab report", 2: "Quiz" }]);
check("a model error comes back blank", await translateAll(AI, "fr", ["boom"]), [""]);
calls.length = 0;
check("one already in the target isn't sent", await translateAll(AI, "en", ["Examen", "Quiz"], ["es", "en"]), ["[English] Examen", ""]);
calls.length = 0;
const many = Array.from({ length: 24 }, (_, i) => `Essay ${i}`);
check("24 texts go in groups of 10 at most, still in order", [await translateAll(AI, "es", many), calls.length], [many.map((t) => `[Spanish] ${t}`), 3]);
check("half an answer gives the half that came", readAnswer({ response: '{"1": "Uno", "2": "Dos", "3": "Tr' }), { 1: "Uno", 2: "Dos" });
check("thinking before the answer is skipped", readAnswer({ response: 'Plan: 1. "Lab" is a lab.\n{"1": "Labor"}' }), { 1: "Labor" });
check("an answer already parsed", readAnswer({ response: { 1: "Uno" } }), { 1: "Uno" });
check("nothing useful", [readAnswer(null), readAnswer({ response: "Sorry" })], [{}, {}]);
check("a title that lost its number is dropped", [plausible("HW 5.5", "Tarea"), plausible("HW 5.5", "Tarea 5.5")], [false, true]);
check("one that repeats itself is dropped", plausible("AP Human Geog A", "用你的东西,用你的东西"), false);

console.log("\nthe log");
{
  const lines: string[] = [], warn = console.warn;
  console.warn = (...a: unknown[]) => { lines.push(a.join(" ")); };
  const said = (content: string) => ({ run: async () => ({ choices: [{ message: { content } }] }) });
  const logged = async (ai: any, texts: string[]) => { lines.length = 0; await translateAll(ai, "es", texts); return lines.map((l) => { const { ms, ...rest } = JSON.parse(l); return { ...rest, timed: typeof ms === "number" }; }); };
  const line = (failed: number, of: number, why: object) => [{ event: "translate_failed", to: "es", failed, of, why, timed: true }];
  check("nothing when it works", await logged(said('{"1": "Prueba 3", "2": "Tarea"}'), ["Quiz 3", "Homework"]), []);
  check("one left out, one that lost its number", await logged(said('{"1": "Prueba"}'), ["Quiz 3", "Homework"]), line(2, 2, { bad_translation: 1, no_answer: 1 }));
  check("the model is down: its error number", await logged({ run: async () => { throw new Error("3040: Capacity temporarily exceeded"); } }, ["Quiz 3"]), line(1, 1, { model_error_3040: 1 }));
  check("an error that repeats the text: not in the log", [await logged({ run: async () => { throw new Error("bad input: Sam Rivera essay 2041"); } }, ["Sam Rivera essay 2041"]), /Sam|2041/.test(lines.join())], [line(1, 1, { model_error: 1 }), false]);
  console.warn = warn;
}

console.log("\nPOST /translate");
const cookie = await cookieFor("5001");
const ok = await call({ to: "zh", texts: ["Unit 3 test", "Chapter 5 quiz"] }, cookie);
check("translates, not cached", [ok.status, ok.data, ok.cache], [200, { texts: ["[Simplified Chinese] Unit 3 test", "[Simplified Chinese] Chapter 5 quiz"] }, "private, no-store"]);
check("signed out: 401", (await call({ to: "es", texts: ["x"] }, "")).status, 401);
check("from another site: refused", (await call({ to: "es", texts: ["x"] }, cookie, ENV, "https://evil.example")).status >= 400, true);
check("bad request: 400", [(await call({ to: "xx", texts: ["x"] }, cookie)).data?.error], ["unknown_language"]);
check("no Workers AI: 503", [(await call({ to: "es", texts: ["x"] }, cookie, { SESSION_SECRET: SECRET, FEATURES_ON: "server-translate" })).data?.error], ["translation_unavailable"]);
// Switch off (the default): only the Averages.io school (app.schoology.com, FULLSCREEN_SCHOOLS, API-key sign-ins).
const OFF = { SESSION_SECRET: SECRET, AI, SIGNIN_SCHOOLS: "district.schoology.com" };
const otherSchool = await cookieFor("5002", "district.schoology.com");
calls.length = 0;
const off = await call({ to: "es", texts: ["x"] }, otherSchool, OFF);
check("switch off, another school: 503 feature_off, the model isn't asked", [off.status, off.data?.error, off.data?.feature, calls.length], [503, "feature_off", "server-translate", 0]);
check("switch off, the Averages.io school: translated", [(await call({ to: "es", texts: ["x"] }, await cookieFor("5003", "app.schoology.com"), OFF)).data?.texts], [["[Spanish] x"]]);
check("switch off, API-key sign-in (no school): translated", [(await call({ to: "es", texts: ["x"] }, cookie, OFF)).status], [200]);
check("switch off, a school in FULLSCREEN_SCHOOLS: translated", [(await call({ to: "es", texts: ["x"] }, otherSchool, { ...OFF, FULLSCREEN_SCHOOLS: "district.schoology.com" })).status], [200]);
check("switch on: every school", [(await call({ to: "es", texts: ["x"] }, otherSchool)).status], [200]);
const storeSays = (status: string) => { const ns: any = { idFromName: (n: string) => n, get: () => ({ status: async () => ({ status }) }), jurisdiction: () => ns }; return ns; };
const BILLING_ON = { ...ENV, FEATURES_ON: "billing,server-translate", STRIPE_SECRET_KEY: "sk_test_" + "x".repeat(24) };
const noPlus = await call({ to: "es", texts: ["x"] }, cookie, { ...BILLING_ON, BILLING: storeSays("canceled") });
check("billing on, no Plus: 403 plus_required, model not asked", [noPlus.status, noPlus.data?.error], [403, "plus_required"]);
const withPlus = await call({ to: "es", texts: ["x"] }, cookie, { ...BILLING_ON, BILLING: storeSays("active") });
check("billing on, with Plus: translated", [withPlus.status, withPlus.data?.texts], [200, ["[Spanish] x"]]);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
