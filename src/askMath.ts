// Ask A.I.'s calculator. Math is worked out by our code, never by the model: a small model guesses at numbers, and when it
// was told the calculator couldn't do something it made an answer up anyway. What this can't work out exactly is said
// plainly instead.

/** The largest number factor() takes: trial division up to its square root stays a few milliseconds. */
export const FACTOR_MAX = 1e13;
const FNS = ["sqrt", "factor", "gcd", "gcf", "lcm", "abs"] as const;

/** A value, or why there isn't one (said to the student as it is). */
export type MathOut = { ok: true; text: string; value: number | null } | { ok: false; why: string };

const group = (n: number) => (Number.isInteger(n) && Math.abs(n) >= 10000 ? n.toLocaleString("en-US") : String(n));
/** A result as the student reads it: whole numbers with commas, others to 4 decimal places. */
export function showNum(v: number): string {
  if (Number.isInteger(v)) return group(v);
  const r = Math.round(v * 10000) / 10000;
  return Number.isInteger(r) ? group(r) : String(r);
}

/** Student or model writing ("8√7", "2^10", "8,927,461,933", "×") as the expression the parser reads. */
export function tidyExpr(expr: string): string {
  let s = String(expr ?? "").replace(/×|·/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-").replace(/\*\*/g, "^").replace(/\s+/g, "");
  // "15% of 80" is 15% times 80
  s = s.replace(/%of/gi, "%*");
  s = s.replace(/√\(/g, "sqrt(").replace(/√(\d+(?:\.\d+)?)/g, "sqrt($1)");
  // thousands commas in a number, but not the commas between a function's numbers: gcd(12,18)
  s = s.replace(/\d{1,3}(?:,\d{3})+(?![\d.])/g, (m, at: number) => (/(?:gcd|gcf|lcm)\([^)]*$/i.test(s.slice(0, at)) ? m : m.replace(/,/g, "")));
  // 8sqrt(7), 2(3+4), (1+2)(3+4): multiplied
  s = s.replace(/(\d|\))(?=sqrt\(|\()/g, "$1*");
  return s;
}

const gcd2 = (a: number, b: number): number => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };

/** The prime factors of a whole number, smallest first ([] for 1). Null when it's too big or not whole. */
export function primeFactors(n: number): number[] | null {
  if (!Number.isSafeInteger(n) || n < 1 || n > FACTOR_MAX) return null;
  const out: number[] = [];
  let m = n;
  for (const p of [2, 3]) while (m % p === 0) { out.push(p); m /= p; }
  for (let d = 5; d * d <= m; d += 6) {
    while (m % d === 0) { out.push(d); m /= d; }
    while (m % (d + 2) === 0) { out.push(d + 2); m /= d + 2; }
  }
  if (m > 1) out.push(m);
  return out;
}

/** "2³ × 3 × 5" style, with powers for repeats. */
const SUP: Record<string, string> = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
function factorText(fs: number[]): string {
  const seen = new Map<number, number>();
  for (const f of fs) seen.set(f, (seen.get(f) ?? 0) + 1);
  return [...seen].map(([p, k]) => group(p) + (k > 1 ? String(k).replace(/\d/g, (d) => SUP[d]) : "")).join(" × ");
}

/** A square root's exact form: 28 → 2√7, 16 → 4, 7 → √7. */
function rootText(n: number): string {
  let k = 1, m = n;
  for (let d = 2; d * d <= m; d++) while (m % (d * d) === 0) { m /= d * d; k *= d; }
  return m === 1 ? String(k) : `${k === 1 ? "" : k}√${m}`;
}
/**
 * When the expression has square roots, the exact form of its value if it's a whole number or a whole number times
 * one square root (√(23+8√7) - √(23-8√7) is 2√7). Recognized from the value: its square is a whole number to within
 * rounding, for squares up to 10 million. Null when it isn't one of those.
 */
export function exactRoot(v: number): string | null {
  if (!Number.isFinite(v)) return null;
  const r = Math.round(v);
  if (Math.abs(v - r) < 1e-9 * Math.max(1, Math.abs(v))) return String(r);
  const sq = v * v, n = Math.round(sq);
  if (n < 2 || n > 1e7 || Math.abs(sq - n) > 1e-9 * Math.max(1, sq)) return null;
  const t = rootText(n);
  return v < 0 ? `-${t}` : t;
}

/**
 * Works out an expression: numbers, + - * / ^ %, parentheses, sqrt(), abs(), gcd() and lcm() (gcf is gcd), and
 * factor(n) as the whole expression. Letters (x, y) mean algebra, which it doesn't do.
 */
export function mathEval(expr: string): MathOut {
  const src = tidyExpr(expr);
  if (!src) return { ok: false, why: "There's no math in that to work out." };
  if (src.length > 200) return { ok: false, why: "That's too long for the calculator." };
  const letters = src.replace(new RegExp(`\\b(?:${FNS.join("|")})\\(`, "gi"), "(").match(/[a-z]/gi);
  if (letters) return { ok: false, why: "That has letters in it, so it's algebra, which my calculator can't do. It works out numbers only." };
  if (/[^0-9.+\-*/()%^,a-z]/i.test(src)) return { ok: false, why: "That isn't something my calculator can read." };
  // factor(n) is a whole answer, not a value
  const fm = /^factor\((\d+)\)$/i.exec(src);
  if (fm) {
    const n = Number(fm[1]);
    if (!Number.isSafeInteger(n) || n > FACTOR_MAX) return { ok: false, why: `That number is too big for me to factor (I can factor whole numbers up to ${FACTOR_MAX.toLocaleString("en-US")}).` };
    if (n < 2) return { ok: true, text: `${group(n)} has no prime factors.`, value: null };
    const fs = primeFactors(n)!;
    return { ok: true, text: fs.length === 1 ? `${group(n)} is a prime number.` : `${group(n)} = ${factorText(fs)}`, value: null };
  }
  let i = 0;
  const peek = () => src[i];
  const want = (c: string) => { if (src[i++] !== c) throw 0; };
  const call = (name: string): number => {
    want("(");
    const args = [sum()];
    while (peek() === ",") { i++; args.push(sum()); }
    want(")");
    if (name === "sqrt") { if (args.length !== 1 || args[0] < 0) throw 0; return Math.sqrt(args[0]); }
    if (name === "abs") { if (args.length !== 1) throw 0; return Math.abs(args[0]); }
    if (!args.every((x) => Number.isSafeInteger(x)) || args.length < 2) throw 0;
    if (name === "gcd" || name === "gcf") return args.reduce(gcd2);
    if (name === "lcm") return args.reduce((a, b) => (a === 0 || b === 0 ? 0 : Math.abs(a * b) / gcd2(a, b)));
    throw 0;
  };
  const atom = (): number => {
    if (peek() === "(") { i++; const v = sum(); want(")"); return v; }
    if (peek() === "-") { i++; return -power(); }
    if (peek() === "+") { i++; return power(); }
    const fn = /^[a-z]+/i.exec(src.slice(i));
    if (fn) { const name = fn[0].toLowerCase(); if (!(FNS as readonly string[]).includes(name) || name === "factor") throw 0; i += fn[0].length; return call(name); }
    const m = /^\d*\.?\d+/.exec(src.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    let v = Number(m[0]);
    if (peek() === "%") { i++; v /= 100; }
    return v;
  };
  // powers group from the right: 2^3^2 is 2^9
  const power = (): number => { const b = atom(); if (peek() === "^") { i++; return Math.pow(b, power()); } return b; };
  const prod = (): number => { let v = power(); while (peek() === "*" || peek() === "/") { const op = src[i++]; const r = power(); v = op === "*" ? v * r : v / r; } return v; };
  const sum = (): number => { let v = prod(); while (peek() === "+" || peek() === "-") { const op = src[i++]; const r = prod(); v = op === "+" ? v + r : v - r; } return v; };
  let v: number;
  try { v = sum(); if (i !== src.length) throw 0; } catch { return { ok: false, why: "That isn't arithmetic my calculator can work out. It does + − × ÷, powers, square roots, percents, GCF, LCM and factoring whole numbers." }; }
  if (!Number.isFinite(v)) return { ok: false, why: "That doesn't have a number for an answer (it divides by zero or is too big)." };
  const exact = /sqrt/i.test(src) ? exactRoot(v) : null;
  const shown = exact && exact !== String(Math.round(v)) ? `${exact} (about ${showNum(v)})` : showNum(v);
  return { ok: true, text: shown, value: v };
}

/** What a math question asks for, in our calculator's words, or why it's math we can't do. */
export type MathAsk = { expr: string; asked: string } | { cant: string; asked: string };

const NUM = String.raw`-?\d{1,3}(?:,\d{3})+|-?\d+`;
const toNum = (s: string) => Number(s.replace(/,/g, ""));
// the words that make it about the student's own things, not a math problem
const OWN = /\b(my|mine|i|me|grades?|scores?|gpa|assignments?|homework|hw|quiz(?:zes)?|tests?|class(?:es)?|due|points?|teacher)\b/i;
// a run of math: numbers, operators, roots and the functions, with at least one operator or function in it
const EXPR = /(?:[-+(√]|\b(?:sqrt|abs|gcd|gcf|lcm)\(|\d)[0-9.,+\-*/^()%√×÷·−\s]*(?:(?:sqrt|abs|gcd|gcf|lcm)\([0-9.,+\-*/^()%√×÷·−\s]*(?:(?:sqrt|abs)\([0-9.,+\-*/^()%√×÷·−\s]*\)[0-9.,+\-*/^()%√×÷·−\s]*)*\)[0-9.,+\-*/^()%√×÷·−\s]*)*/gi;

/**
 * A math problem that stands on its own ("Factor 8,927,461,933", "simplify √(23+8√7) − √(23−8√7)", "gcf of 84 and
 * 126", "2^10 * 3"): what to work out, or what kind of math it is when our calculator can't do it (algebra). Null when the
 * question isn't one, or is about the student's own grades or work (those go to the lookups).
 */
export function mathProblem(q: string): MathAsk | null {
  const t = String(q ?? "").trim();
  if (!t || t.length > 300 || OWN.test(t.replace(/\b(?:give|tell|show|help) me\b/gi, ""))) return null;
  const low = t.toLowerCase();
  let m = low.match(new RegExp(String.raw`\b(?:factor(?:i[sz]e)?|prime factori[sz]ation of|prime factors of|factors of)\s+(${NUM})\b`));
  if (m) return { expr: `factor(${toNum(m[1])})`, asked: t };
  m = low.match(new RegExp(String.raw`\b(gcd|gcf|hcf|greatest common (?:factor|divisor)|highest common factor|lcm|least common multiple|lowest common multiple)\s+(?:of\s+)?(${NUM})\s*(?:,|and|&)\s*(${NUM})(?:\s*(?:,|and|&)\s*(${NUM}))?`));
  if (m) {
    const fn = /lcm|least|lowest/.test(m[1]) ? "lcm" : "gcd";
    return { expr: `${fn}(${[m[2], m[3], m[4]].filter(Boolean).map(toNum).join(",")})`, asked: t };
  }
  // algebra: an equation or expression with a letter for a number
  if (/\b(?:solve|expand|simplify|factor|evaluate|find)\b/.test(low) && /(?:\d|\))\s*[a-z]\b|\b[a-z]\s*[\^²³]|\b[a-z]\s*[+\-=]\s*\d|=/.test(low.replace(/\b(?:sqrt|abs|gcd|gcf|lcm)\(/g, "(").replace(/[a-z]{2,}/g, " "))) {
    return { cant: "That's algebra (it has a letter like x in it), which my calculator can't do. It works out numbers only.", asked: t };
  }
  const ask = /\b(?:simplify|evaluate|compute|calculate|work out|what(?:'s| is)|whats|find|solve)\b|^[\s\d(√-]|^(?:sqrt|abs|gcd|gcf|lcm)\(/.test(low);
  if (!ask) return null;
  const runs = (t.replace(/(\d)\s*%\s*of\s+(?=[\d(√-])/gi, "$1%*").match(EXPR) ?? []).map((x) => x.trim().replace(/[.,]$/, "")).filter((x) => /\d/.test(x) && /[-+*/^%√×÷·−(]|sqrt|gcd|gcf|lcm|abs/i.test(x.replace(/^-/, "")));
  if (!runs.length) return null;
  const expr = runs.sort((a, b) => b.length - a.length)[0];
  // "what's 3 or 4": a lone number with nothing to work out
  if (!/[-+*/^%√×÷·−]|sqrt|gcd|gcf|lcm|abs/i.test(expr.replace(/^-/, ""))) return null;
  return { expr, asked: t };
}

/** The answer to a math problem, said by our code: the result, or plainly what the calculator can't do. */
export function mathAnswer(p: MathAsk): { text: string; run: string; out: string[]; ok: boolean } {
  if ("cant" in p) return { text: `${p.cant} I can explain how to solve it step by step if you'd like.`, run: "", out: [p.cant], ok: false };
  const r = mathEval(p.expr);
  // our code works it out here, so no command is sent: the step says what was worked out instead
  const run = `calc ${p.expr.replace(/%\*/g, "% of ")}`;
  // what it can't do gets an offer to explain the steps; a sum with no answer (1/0) doesn't
  if (!r.ok) return { text: /^That doesn't have a number/.test(r.why) ? r.why : `${r.why} I can explain how to work it out step by step if you'd like.`, run, out: [r.why], ok: false };
  const factor = /^factor\(/i.test(p.expr);
  const both = /^(gcd|lcm)\(([^)]*)\)$/i.exec(p.expr);
  if (both && r.value !== null) {
    const ns = both[2].split(",").map((x) => showNum(Number(x)));
    const text = `The ${both[1].toLowerCase() === "lcm" ? "least common multiple" : "greatest common factor"} of ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]} is ${showNum(r.value)}.`;
    return { text, run, out: [text], ok: true };
  }
  const exactAsked = /\bexact|radical|simplest form\b/i.test(p.asked);
  const said = p.expr.replace(/%\*/g, "% of ");
  const text = factor ? r.text
    : r.value !== null && exactAsked && !/√/.test(r.text) && !Number.isInteger(r.value) ? `${said} is about ${r.text}. I couldn't find an exact form for it, so that's rounded to 4 decimal places.`
    : `${said} = ${r.text}`;
  return { text, run, out: [text], ok: true };
}
