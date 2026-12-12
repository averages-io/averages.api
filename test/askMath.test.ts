// Ask A.I.'s calculator (src/askMath.ts) and how math questions are answered: worked out by our code, or what it can't
// do said plainly. The model is never asked to write a math answer, so it can't guess one.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/askMath.test.ts
import { exactRoot, mathAnswer, mathEval, mathProblem, primeFactors, showNum, tidyExpr } from "../src/askMath.ts";
import { ask, memoryCounter, resolveFollowUp } from "../src/ask.ts";
import { calc } from "../src/askTools.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
const val = (e: string) => { const r = mathEval(e); return r.ok ? r.value : null; };
const txt = (e: string) => { const r = mathEval(e); return r.ok ? r.text : r.why; };
const answer = (q: string) => { const p = mathProblem(q); return p ? mathAnswer(p).text : null; };

console.log("the calculator");
check("arithmetic, as before", val("(18+15+20)/60*100"), 88.33333333333333);
check("a percent", val("50% * 40"), 20);
check("15% of 80", val("15% of 80"), 12);
check("powers, from the right", [val("2^10"), val("2**3"), val("2^3^2")], [1024, 8, 512]);
check("square roots", val("sqrt(49)+sqrt(16)"), 11);
check("√ and implied times", [val("8√7") === 8 * Math.sqrt(7), val("2(3+4)"), val("(1+2)(3+4)")], [true, 14, 21]);
check("thousands commas", val("8,927,461,933 / 13"), 686727841);
check("gcd keeps its commas", [val("gcd(84,126)"), val("gcf(12,18,30)"), val("lcm(4,6,10)")], [42, 6, 60]);
check("not code", val("process.exit()"), null);
check("letters are algebra, said so", /algebra/.test(txt("2x+3")), true);
check("divide by zero: no number", /doesn't have a number/.test(txt("1/0")), true);
check("square root of a negative: not worked out", val("sqrt(-4)"), null);
check("calc() for the lookups still answers a number", [calc("(18+15+20)/60*100"), calc("process.exit()"), calc("50% * 40")], [88.33333333333333, null, 20]);
check("tidying: × ÷ −", tidyExpr("3 × 4 ÷ 2 − 1"), "3*4/2-1");

console.log("\nexact answers");
check("primes", primeFactors(8927461933), [13, 31, 22152511]);
check("a prime", primeFactors(97), [97]);
check("too big to factor", primeFactors(1e14), null);
check("factor(), shown with powers", [txt("factor(8927461933)"), txt("factor(360)"), txt("factor(97)")], ["8,927,461,933 = 13 × 31 × 22,152,511", "360 = 2³ × 3² × 5", "97 is a prime number."]);
check("a nested radical's exact form", txt("sqrt(23+8*sqrt(7)) - sqrt(23-8*sqrt(7))"), "2√7 (about 5.2915)");
check("exact forms", [exactRoot(Math.sqrt(50)), exactRoot(Math.sqrt(2)), exactRoot(4), exactRoot(-2 * Math.sqrt(3)), exactRoot(Math.PI)], ["5√2", "√2", "4", "-2√3", null]);
check("numbers as shown", [showNum(8927461933), showNum(1 / 3), showNum(2.5)], ["8,927,461,933", "0.3333", "2.5"]);

console.log("\nmath questions");
check("factor a number", answer("Factor 8,927,461,933 into its prime factors."), "8,927,461,933 = 13 × 31 × 22,152,511");
check("simplify to an exact radical", answer("Simplify to a single exact radical: sqrt(23 + 8*sqrt(7)) - sqrt(23 - 8*sqrt(7))"), "sqrt(23 + 8*sqrt(7)) - sqrt(23 - 8*sqrt(7)) = 2√7 (about 5.2915)");
check("with √ and a minus sign", answer("simplify √(23+8√7) − √(23−8√7)"), "√(23+8√7) − √(23−8√7) = 2√7 (about 5.2915)");
check("a percent of a number", answer("what is 15% of 80"), "15% of 80 = 12");
check("gcf and lcm", [answer("gcf of 84 and 126"), answer("lcm of 4, 6 and 10")], ["The greatest common factor of 84 and 126 is 42.", "The least common multiple of 4, 6 and 10 is 60."]);
check("algebra: said plainly, with an offer to explain", answer("solve 2x + 3 = 11"), "That's algebra (it has a letter like x in it), which my calculator can't do. It works out numbers only. I can explain how to solve it step by step if you'd like.");
check("too big: said plainly", /too big for me to factor/.test(answer("factor 99999999999999") ?? ""), true);
check("no exact form: says it's rounded", answer("simplify to an exact radical: sqrt(2)+sqrt(3)"), "sqrt(2)+sqrt(3) is about 3.1463. I couldn't find an exact form for it, so that's rounded to 4 decimal places.");
check("not math problems", ["what is my grade in chem", "what's due tomorrow", "explain photosynthesis", "what is the capital of France", "what is 3", "what's my average if I get 90 on the test", "how many days until Dec 25"].map(mathProblem), [null, null, null, null, null, null, null]);

console.log("\nafter a question asked back");
const asked = [{ q: "what about the hard one", a: "Which class or assignment are you referring to?" }];
check("a math problem is its own question", resolveFollowUp("Factor 8,927,461,933 into its prime factors.", asked, ["AP Chemistry"]), "Factor 8,927,461,933 into its prime factors.");
check("a short reply still answers it", resolveFollowUp("chem", asked, ["AP Chemistry"]), "what about the hard one (chem)");

console.log("\nthe model isn't asked");
{
  let calls = 0;
  const AI: any = { async run() { calls++; return { response: "The grade is 8927461933." }; } };
  const r: any = await ask({ ai: AI, counter: memoryCounter() }, "u1", { question: "Factor 8,927,461,933 into its prime factors.", rows: [], useMessages: false, lang: "en", perms: ["assignments"], history: asked } as any, []);
  check("factoring: our answer, no model call", [r.parts?.[0]?.text, calls], ["8,927,461,933 = 13 × 31 × 22,152,511", 0]);
  const r2: any = await ask({ ai: AI, counter: memoryCounter() }, "u1", { question: "solve 2x + 3 = 11", rows: [], useMessages: false, lang: "en", perms: ["assignments"], history: [] } as any, []);
  check("algebra: says it can't, no model call", [/can't do/.test(r2.parts?.[0]?.text ?? ""), calls], [true, 0]);
}
{
  // the model picks the calculator for something it can't do: our code says so, the model doesn't write around it
  let answers = 0;
  const AI: any = { async run(_m: string, input: any) {
    if (input?.tools) return { choices: [{ message: { content: "", tool_calls: [{ function: { name: "calculate", arguments: JSON.stringify({ expression: "x^2 - 4" }) } }] } }] };
    answers++; return { response: "The answer is 4." };
  } };
  const why = "That has letters in it, so it's algebra, which my calculator can't do. It works out numbers only.";
  const box: any = { names: ["calculate", "list_classes"], specs: [{ type: "function", function: { name: "calculate", description: "", parameters: { type: "object", properties: {} } } }],
    async context() { return { text: "", classes: [] }; },
    async run(name: string) { return { head: why, items: [], more: 0, facts: [], answer: why, step: { title: "Did the math", run: "", out: [why] } }; } };
  const r: any = await ask({ ai: AI, counter: memoryCounter() }, "u1", { question: "what do you get for the zeros of my parabola thing", rows: [], useMessages: false, lang: "en", perms: ["assignments"], history: [] } as any, [], [], box);
  check("a calculator that couldn't: said as it is, no answer written by the model", [r.parts?.[0]?.text, answers], [why, 0]);
}
{
  // a lookup that needs something from the student: asked as it is
  const AI: any = { async run(_m: string, input: any) {
    if (input?.tools) return { choices: [{ message: { content: "", tool_calls: [{ function: { name: "what_if", arguments: "{}" } }] } }] };
    return { response: "You need a 93 on it." };
  } };
  const box: any = { names: ["what_if"], specs: [{ type: "function", function: { name: "what_if", description: "", parameters: { type: "object", properties: {} } } }],
    async context() { return { text: "", classes: ["AP Chemistry"] }; },
    async run() { return { head: "What score? Say a percent (80) or points (40/50).", items: [], more: 0, facts: [], step: { title: "Tried a what-if", run: "", out: [] } }; } };
  const r: any = await ask({ ai: AI, counter: memoryCounter() }, "u1", { question: "what if I do well on the chem final", rows: [], useMessages: false, lang: "en", perms: ["grades"], history: [] } as any, [], [], box);
  // (the model may still be asked whether to look up more; it never writes this answer)
  check("a lookup that needs more: its question, not a guess", [r.parts?.length, r.parts?.[0]?.text], [1, "What score? Say a percent (80) or points (40/50)."]);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
