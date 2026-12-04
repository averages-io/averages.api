// Ask A.I.'s steps show each command as a shell line: `$ use find_assignments class="Spanish 2A" sort="lowest"`,
// `$ dir /schoology/sections/123/assignments limit=200`, `$ dir /ai/users/permissions`.

/** The hard-coded error for a read whose box is off: our code refuses before Schoology is asked, so nothing is read. */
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
  if (name === "today") return "$ date";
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
  for (const [k, v] of new URLSearchParams(q)) args[k] = /^\d+$/.test(v) ? Number(v) : v === "true" || v === "false" ? v === "true" : v;
  return cmd(/^\d+$/.test(last) ? "cat" : "dir", args, `/schoology${p}`);
}
