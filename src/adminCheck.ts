// A page for finding out what Schoology says about an admin, before the admin panel is built on it. Schoology's API has
// no field for "this person is an admin", and what its signed note says about one isn't written down anywhere.
//
// Only while ADMIN_CHECK is "1" (wrangler.jsonc). It signs nobody in, keeps nothing and logs nothing it reads. Each
// person only sees what Schoology says about them. Delete this file, its routes and ADMIN_CHECK once the panel is built.

export const adminCheckOn = (env: { ADMIN_CHECK?: string }): boolean => String(env?.ADMIN_CHECK ?? "").trim() === "1";

const esc = (v: unknown) => String(v).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** Long ids show their last three digits only, so a picture of the page doesn't give them away. */
export const shorten = (v: string) => (/^\d{6,}$/.test(v) ? `…${v.slice(-3)} (${v.length} digits)` : v === "" ? "(empty)" : v);

export type Row = [string, string];
const table = (rows: Row[]) => `<table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;

/** The page. `note`: what the signed note says. `asked`: what Schoology answered after Approve. Neither: how to start. */
export function checkPage(p: { note?: Row[]; asked?: Row[]; problem?: string }): Response {
  const body = p.problem ? `<p>${esc(p.problem)}</p>`
    : p.asked ? `<h2>What Schoology answered</h2>${table(p.asked)}<p>That's everything. Take a screenshot of this page too.</p>`
    : p.note ? `<h2>What the signed note says</h2>${table(p.note)}<p>Take a screenshot, then do the second half:</p><p><a class="b" href="/auth/schoology/check/ask">Ask Schoology about my role</a></p>`
    : `<p>Open Averages.io from inside Schoology first. Then come back to this page within 10 minutes, in the same browser.</p>`;
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Admin check</title><style>body{margin:0 auto;max-width:680px;padding:32px 20px;font:16px/1.5 system-ui,sans-serif;color:#1d1d1f;background:#fafafa}h1{font-size:24px}h2{font-size:18px}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e5e5e5}th,td{padding:10px 14px;text-align:left;border-top:1px solid #e5e5e5;overflow-wrap:anywhere;vertical-align:top}th{width:42%;font-weight:600}.b{display:inline-block;padding:10px 18px;border-radius:8px;background:#1f6fe5;color:#fff;text-decoration:none;font-weight:600}</style><h1>Admin check</h1>${body}</html>`;
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  } });
}

type Get = (path: string) => Promise<any>;
/** What the API says about someone's role, once they pressed Approve. `get` reads Schoology as them. */
export async function askAboutRole(me: Record<string, unknown>, get: Get): Promise<Row[]> {
  const has = (k: string) => (me[k] === undefined || me[k] === null ? "(not given)" : shorten(String(me[k])));
  const rows: Row[] = [["role_id", has("role_id")], ["school_id", has("school_id")], ["building_id", has("building_id")]];
  // names of fields only: is there one about admins that the docs leave out?
  const odd = Object.keys(me).filter((k) => /admin|role|perm|staff|faculty/i.test(k) && k !== "role_id");
  rows.push(["Other fields about roles", odd.length ? odd.map((k) => `${k} = ${typeof me[k] === "object" ? "(a list)" : shorten(String(me[k]))}`).join(", ") : "none"]);
  const read = async (path: string): Promise<{ v?: any; why?: string }> => {
    try { return { v: await get(path) }; } catch (e) { return { why: `refused (${(e as { status?: number })?.status ?? "error"})` }; }
  };
  const id = String(me.role_id ?? "");
  if (/^\d{1,20}$/.test(id)) {
    const { v, why } = await read(`/roles/${id}`);
    rows.push(["Role's name", why ?? String(v?.title ?? "(not given)")], ["Role is faculty", why ?? String(v?.faculty ?? "(not given)")], ["role_type", why ?? String(v?.role_type ?? "(not given)")]);
  }
  const all = await read("/roles");
  const list = Array.isArray(all.v?.role) ? all.v.role : [];
  rows.push(["Every role here", all.why ?? (list.map((r: any) => `${r?.title} (faculty ${r?.faculty ?? "?"})`).join(", ") || "(none)")]);
  return rows;
}
