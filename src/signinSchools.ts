import { isDemoSession } from "./session.ts";

/**
 * Which schools' students may use Averages.io. A district has to install Averages.io from the
 * Schoology App Center before its students' accounts can be read; until the app is approved there,
 * that means only the developer sandbox (app.schoology.com). Any other school, such as the App Center
 * reviewers' test site or a district that has installed the app, is added in SIGNIN_SCHOOLS: a
 * comma-separated list of Schoology addresses, for example "powerschool.schoology.com,lincolnusd.schoology.com".
 */
export const SANDBOX_SCHOOL = "app.schoology.com";
const SANDBOX_ALIASES = ["schoology.com", "www.schoology.com"];

function clean(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
}

export function allowedSchools(env: { SIGNIN_SCHOOLS?: string } | undefined): Set<string> {
  const out = new Set<string>([SANDBOX_SCHOOL]);
  for (const d of String(env?.SIGNIN_SCHOOLS ?? "").split(",")) {
    const v = clean(d);
    if (v) out.add(SANDBOX_ALIASES.includes(v) ? SANDBOX_SCHOOL : v);
  }
  return out;
}

/** True when students from this Schoology address may sign in. */
export function signinAllowed(domain: unknown, env: { SIGNIN_SCHOOLS?: string } | undefined): boolean {
  const d = clean(domain);
  if (!d) return false;
  return allowedSchools(env).has(SANDBOX_ALIASES.includes(d) ? SANDBOX_SCHOOL : d);
}

/**
 * Whether a sealed session may still be used. Demo, the App Center reviewer account and Google sign-ins
 * never touch a district's Schoology. A personal Schoology API key (a session with no access token) skips
 * the district's install, so it never may. A Sign in with Schoology session may while its school is allowed;
 * ones from before the school was kept in the session all came through the sandbox.
 */
export function sessionAllowed(
  session: { uid: string; token?: string; sd?: unknown; g?: unknown },
  env: { SIGNIN_SCHOOLS?: string } | undefined
): boolean {
  if (isDemoSession(session) || String(session.uid).startsWith("r:") || session.g) return true;
  if (!session.token) return false;
  return signinAllowed(typeof session.sd === "string" ? session.sd : SANDBOX_SCHOOL, env);
}
