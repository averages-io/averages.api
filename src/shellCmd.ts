// Ask A.I.'s steps show each command as a shell line: `$ use find_assignments class="Spanish 2A" sort="lowest"`,
// `$ dir /schoology/sections/123/assignments limit=200`, `$ dir /ai/users/permissions`.

/** How the API refuses a command outside the question's pass (POST /ai/sh answers 403): nothing is read. */
export const ACCESS_DENIED = "403 Access denied";

/** A value as it's written after `key=`: numbers and true/false bare, anything else in quotes. */
export function shq(v: unknown): string {
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  const s = Array.isArray(v) ? v.join(",") : typeof v === "string" ? v : JSON.stringify(v);
  return `"${s.replace(/["\\]/g, "\\$&")}"`;
}
/** A path or word as a plain argument: in quotes only when it has a space or a quote. */
const word = (s: string) => (/[\s"'\\]/.test(s) ? shq(s) : s);

/** `$ name arg … key=value …`, leaving out empty values. */
export function cmd(name: string, args: Record<string, unknown> = {}, ...pos: string[]): string {
  const kv = Object.entries(args)
    .filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k}=${shq(v)}`);
  return `$ ${[name, ...pos.map(word), ...kv].join(" ")}`;
}

/** A lookup, as the step shows it. */
export function toolCmd(name: string, args: Record<string, unknown> = {}): string {
  if (name === "available_permissions") return cmd("dir", {}, "/ai/users/permissions");
  if (name === "list_tools") return cmd("dir", {}, "/ai/tools");
  if (name === "today") return cmd("date", args);
  if (name === "ls") { const { path, ...rest } = args; return cmd("ls", rest, String(path ?? "/")); }
  if (name === "calculate") { const { expression, ...rest } = args; return expression !== undefined ? cmd("calc", rest, String(expression)) : cmd("calc", rest); }
  // a lookup by its name: `$ use find_assignments class="Spanish 2A"`
  return cmd("use", args, name);
}
/** The same, without the prompt, for a line of output ("tool_call: use find_assignments class=…"). */
export const toolLine = (name: string, args: Record<string, unknown> = {}) => toolCmd(name, args).slice(2);

/** A Schoology request: `dir` for a list, `cat` for one item, its query as key=value. */
export function readCmd(path: string): string {
  const [p, q = ""] = path.replace(/^\/v1(?=\/)/, "").split("?");
  const last = p.split("/").filter(Boolean).pop() ?? "";
  const args: Record<string, unknown> = {};
  for (const [k, v] of new URLSearchParams(q)) args[k] = /^(0|[1-9]\d{0,14})$/.test(v) ? Number(v) : v === "true" || v === "false" ? v === "true" : v;
  return cmd(/^\d+$/.test(last) ? "cat" : "dir", args, `/schoology${p}`);
}

/** A command line as the API reads it: the inverse of cmd(). Quoted values are strings; bare ones numbers or true/false when they look it. */
export interface Line { name: string; pos: string[]; kv: Record<string, string | number | boolean> }
export function parseLine(line: string): Line | null {
  const s = String(line ?? "").trim();
  if (!s || s.length > 4000) return null;
  const toks: { text: string; quoted: boolean; key?: string }[] = [];
  for (let i = 0; i < s.length;) {
    if (/\s/.test(s[i])) { i++; continue; }
    const m = /^([A-Za-z_]\w*)=/.exec(s.slice(i));
    const key = m && toks.length ? m[1] : undefined;
    if (key) i += m![0].length;
    let text = "", quoted = false;
    if (s[i] === '"') {
      quoted = true;
      for (i++; i < s.length && s[i] !== '"'; i++) { if (s[i] === "\\" && i + 1 < s.length) i++; text += s[i]; }
      if (s[i] !== '"') return null;
      i++;
    } else {
      while (i < s.length && !/\s/.test(s[i])) { if (s[i] === '"') return null; text += s[i++]; }
    }
    if (i < s.length && !/\s/.test(s[i])) return null;
    toks.push({ text, quoted, key });
  }
  const [head, ...rest] = toks;
  if (!head || head.quoted || !/^[a-z][a-z_]*$/.test(head.text)) return null;
  const out: Line = { name: head.text, pos: [], kv: {} };
  for (const t of rest) {
    if (t.key === undefined) { out.pos.push(t.text); continue; }
    out.kv[t.key] = t.quoted ? t.text : /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(t.text) ? Number(t.text) : t.text === "true" ? true : t.text === "false" ? false : t.text;
  }
  return out;
}
