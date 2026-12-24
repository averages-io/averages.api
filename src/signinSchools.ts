import { isDemoSession } from "./session.ts";

/**
 * Which schools' students may sign in on the website. Everyone else opens Averages.io from inside Schoology
 * (src/schoologyLaunch.ts), which only works where a district has installed it.
 *   - The developer sandbox's address, app.schoology.com. Many schools share it, so the student's school id is checked
 *     too once Schoology says who they are (websiteSchool): only the Averages.io school's (index.ts averagesSchoolIds).
 *   - SIGNIN_SCHOOLS: a comma-separated list of Schoology addresses, such as the App Center reviewers' test site
 *     ("powerschool.schoology.com").
 * The "gated-signin" switch turns the website's sign-in off for all of them.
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
 * After Schoology says who they are: whether this student's school may use the website's sign-in. At
 * app.schoology.com that takes one of the Averages.io school's ids; with none set, nobody.
 */
export function websiteSchool(domain: unknown, si: unknown, ids: readonly string[], env: { SIGNIN_SCHOOLS?: string } | undefined): boolean {
  if (!signinAllowed(domain, env)) return false;
  const d = clean(domain);
  if (d !== SANDBOX_SCHOOL && !SANDBOX_ALIASES.includes(d)) return true;
  return Array.isArray(si) && si.some((id) => ids.includes(String(id)));
}

/**
 * Whether a sealed session may still be used. Demo and the App Center reviewer account
 * never touch a district's Schoology. A personal Schoology API key (a session with no access token) skips
 * the district's install, so it never may. One opened from inside Schoology (la) may: their school has it, and
 * Schoology ends the token when it doesn't any more. A sign-in on the website may while its school is allowed; ones
 * from before the school was kept in the session all came through the sandbox.
 */
export function sessionAllowed(
  session: { uid: string; token?: string; sd?: unknown; la?: unknown },
  env: { SIGNIN_SCHOOLS?: string } | undefined
): boolean {
  if (isDemoSession(session) || String(session.uid).startsWith("r:")) return true;
  if (!session.token) return false;
  if (session.la === true) return true;
  return signinAllowed(typeof session.sd === "string" ? session.sd : SANDBOX_SCHOOL, env);
}
