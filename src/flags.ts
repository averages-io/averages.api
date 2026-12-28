// Feature switches you can flip without a deploy: Cloudflare Flagship.

export const DEFAULTS = {
  "canva-integration": true,
  "onedrive-integration": true,
  "drive-integration": true,
  "schoology-signin": true,
  "test-signin": true,
  "maintenance-banner": false,
  "turnin-feature": true,
  "messaging-features": true,
  "notifications-features": true,
  billing: false,
  "calendar-sync": true,
  "live-grades": true,
  fullscreen: true,
  "schoology-oauth": true,
  // Advanced translation's "Translate on our server". Off = only the Averages.io school can use it
  // (fullscreenTester in src/index.ts: the app.schoology.com sandbox school, FULLSCREEN_SCHOOLS, and API-key
  // sign-ins). On = every student. Stays off until PowerSchool says in writing that Workers AI may process
  // Schoology data (Developer Terms §3.2.1: not outside the US without permission, and Workers AI doesn't
  // promise a region). On-device translation doesn't need it. Turn on in Flagship, or with
  // FEATURES_ON="server-translate" in wrangler.jsonc. Not in featureForRoute: /translate checks it itself.
  "server-translate": false,
  // A.I. search on the student's own device (the app's averages-ai.js). Off = only the Averages.io
  // school sees it (same list as server-translate); on = every student. Nothing is sent to us or anyone: the model
  // runs in the browser. Turn on in Flagship, or with FEATURES_ON="ai-search".
  "ai-search": false,
  // Windowed's themes (Glass, Compact, Bubbly, Aero, Desktop). On for everyone (2026-12-15): the old uploaded
  // backgrounds they replaced are gone, so without them Windowed only has its accent color. Off = no themes anywhere.
  "windowed-themes": true,
  // Ask A.I.: POST /ai/ask, a server answer (IBM Granite 4.0 H Micro on Workers AI) for Averages Plus students.
  // Off = only the Averages.io school (same list as server-translate); on = every student. Turn on in Flagship,
  // or with FEATURES_ON="ai-ask". Stays off until the privacy policy and App Center listing are updated.
  "ai-ask": false,
  // Read-only tools for A.I. agents in the student's own browser (Chrome's WebMCP, the app's averages-webmcp.js):
  // what's due, grades, categories, files and more, answered from what the page already loaded. Off = only the
  // Averages.io school (same list as server-translate); on = every student. Never in Incognito. Turn on in Flagship,
  // or with FEATURES_ON="webmcp". Stays off until the privacy policy says agents see what the student sees.
  webmcp: false,
  // Everyone signs in by opening Averages.io from inside Schoology (src/schoologyLaunch.ts), which only works where a
  // school has installed it. On = Log in on the website never signs anyone in: it opens the school's Schoology instead.
  // Off = the website still signs in the Averages.io school and SIGNIN_SCHOOLS (src/signinSchools.ts). People already
  // signed in stay signed in. Turn on in Flagship, or with FEATURES_ON="gated-signin".
  "gated-signin": false,
  // Class leaderboards (src/leaderboardRoutes.ts): the Leaderboard tab on a course page. On for everyone. Off = no tab
  // and nothing answers, for anyone (what's saved stays for when it's back on, and leaving or deleting still works).
  leaderboard: true,
  // The admin panel (app.averages.io/admin, src/adminRoutes.ts) and what schools' admins turned off in it
  // (src/schoolRules.ts). Off = only the Averages.io school: nobody else can open it, and no other school's switches
  // count. On = every district. Turn on in Flagship, or with FEATURES_ON="admin-panel".
  "admin-panel": false,
  // Blueprints (blueprints.averages.app, src/blueprints.ts): the Blueprint buttons, its row in Connected apps, and the
  // grades it asks for. Off = only the beta school, whose Schoology school id is in BETA_SCHOOL (index.ts betaStudent;
  // not set = nobody). On = every student. Turn on in Flagship, or with FEATURES_ON="blueprints". Stays off until the
  // privacy policy and Your data name it, and PowerSchool has said the second address is fine.
  blueprints: false,
} as const;

/** Switches that, while off, still answer "on" for the Averages.io school (src/index.ts schoolFeature). */
export const SCHOOL_WHEN_OFF: readonly FeatureKey[] = ["server-translate", "ai-search", "ai-ask", "webmcp", "blueprints"];

export type FeatureKey = keyof typeof DEFAULTS;
export type Features = Record<FeatureKey, boolean>;
export const FEATURE_KEYS = Object.keys(DEFAULTS) as FeatureKey[];

/** How long a request waits for Flagship before using the fallbacks. */
export const FLAG_WAIT_MS = 400;

interface FlagshipLike {
  getBooleanValue(key: string, defaultValue: boolean, context?: Record<string, unknown>): Promise<boolean>;
  getStringValue?(key: string, defaultValue: string, context?: Record<string, unknown>): Promise<string>;
}

function answer(p: Promise<boolean>, fallback: boolean, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(typeof v === "boolean" ? v : fallback); },
      () => { clearTimeout(timer); resolve(fallback); }
    );
  });
}

function listed(value: unknown): Set<string> {
  return new Set(typeof value === "string" ? value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : []);
}

/** Without Flagship: DEFAULTS, then FEATURES_ON / FEATURES_OFF (off wins if a key is in both). */
export function fallbackFeatures(env: object): Features {
  const on = listed((env as any).FEATURES_ON);
  const off = listed((env as any).FEATURES_OFF);
  const out = {} as Features;
  for (const k of FEATURE_KEYS) out[k] = off.has(k) ? false : on.has(k) ? true : DEFAULTS[k];
  return out;
}

/** Every switch's current answer. Never throws. */
export async function readFeatures(env: object, ms = FLAG_WAIT_MS): Promise<Features> {
  const base = fallbackFeatures(env);
  const flags = (env as any).FLAGS as FlagshipLike | undefined;
  if (!flags || typeof flags.getBooleanValue !== "function") return base;
  const pairs = await Promise.all(
    FEATURE_KEYS.map(async (k) => {
      let on = base[k];
      try {
        on = await answer(flags.getBooleanValue(k, base[k]), base[k], ms);
      } catch {
        on = base[k];
      }
      return [k, on] as const;
    })
  );
  return Object.fromEntries(pairs) as Features;
}

/**
 * The early-access keys: FEATURES_EARLY plus Flagship's "early-access" string
 * flag. Only real switch keys count. Never throws.
 */
export async function readEarly(env: object, ms = FLAG_WAIT_MS): Promise<FeatureKey[]> {
  const keys = listed((env as any).FEATURES_EARLY);
  const flags = (env as any).FLAGS as FlagshipLike | undefined;
  if (flags && typeof flags.getStringValue === "function") {
    try {
      const text = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve(""), ms);
        flags.getStringValue!("early-access", "").then(
          (v) => { clearTimeout(timer); resolve(typeof v === "string" ? v : ""); },
          () => { clearTimeout(timer); resolve(""); }
        );
      });
      for (const k of listed(text)) keys.add(k);
    } catch {
      /* Flagship unavailable: the var alone */
    }
  }
  return FEATURE_KEYS.filter((k) => keys.has(k));
}

/**
 * How long one Flagship answer is used for. Every request used to wait on Flagship (15 lookups, up to 400 ms) before
 * it started; now a Worker asks at most every 15 seconds and the requests in between start straight away. A switch
 * flipped in Flagship takes effect within 15 seconds.
 *
 * Only a finished answer is kept, never the lookup itself: a promise belongs to the request that made it, so when
 * that request ended first (the browser left the page), every other request waiting on it failed with "This promise
 * was created by a request that has since ended" and the Worker answered 500. Requests that arrive while a lookup
 * is still going each ask for themselves.
 */
export const FLAG_KEEP_MS = 15_000;
const kept = new WeakMap<object, { at: number; answer: [Features, FeatureKey[]] }>();

/** env plus FEATURES (the answers for this request) and EARLY (the early-access keys). */
export async function withFlags<E extends object>(env: E, ms = FLAG_WAIT_MS, now = Date.now(), info?: { kept: boolean }): Promise<E & { FEATURES: Features; EARLY: FeatureKey[] }> {
  const flags = (env as any).FLAGS;
  const hit = flags && typeof flags === "object" ? kept.get(flags) : undefined;
  const fresh = !!(hit && now - hit.at >= 0 && now - hit.at < FLAG_KEEP_MS);
  if (info) info.kept = fresh;
  let answer: [Features, FeatureKey[]];
  if (fresh) answer = hit!.answer;
  else {
    answer = await Promise.all([readFeatures(env, ms), readEarly(env, ms)]);
    if (flags && typeof flags === "object") kept.set(flags, { at: now, answer });
  }
  const [FEATURES, EARLY] = answer;
  return { ...env, FEATURES, EARLY };
}

/** Whether a switch that's off is in early access for Plus members (this request's list). */
export function earlyKey(env: object, key: FeatureKey): boolean {
  const e = (env as any).EARLY;
  return Array.isArray(e) && e.includes(key);
}

/** One switch, from env.FEATURES when this request has it, else the fallbacks. */
export function featureOn(env: object, key: FeatureKey): boolean {
  const f = (env as any).FEATURES as Features | undefined;
  return f && typeof f[key] === "boolean" ? f[key] : fallbackFeatures(env)[key];
}

/**
 * Which switch a request needs, or null. Reading what you already turned in
 * (/submit/history), turning notifications off (DELETE /push...) and the
 * push config stay open, so nothing gets stuck on. So does Stripe's page to
 * cancel (/billing/portal): someone still paying can always stop.
 */
export function featureForRoute(method: string, path: string): FeatureKey[] {
  const m = method.toUpperCase();
  const need: FeatureKey[] = [];
  if (path === "/canva" || path.startsWith("/canva/")) {
    need.push("canva-integration");
    // Exporting a design as a PDF is how a Canva design gets turned in.
    if (/^\/canva\/(designs\/[^/]+\/export|exports\/)/.test(path)) need.push("turnin-feature");
  }
  if (/^\/cloud\/gdrive(\/|$)/.test(path)) need.push("drive-integration");
  if (/^\/cloud\/onedrive(\/|$)/.test(path)) need.push("onedrive-integration");
  // Reading what was turned in (and its comments) stays open when turning in is off.
  if (path.startsWith("/submit/") && !(m === "GET" && (path === "/submit/history" || path === "/submit/comments"))) need.push("turnin-feature");
  if (path === "/messages" || path.startsWith("/messages/")) need.push("messaging-features");
  if (path.startsWith("/push/") && m !== "DELETE" && path !== "/push/config") need.push("notifications-features");
  if (path === "/billing/checkout") need.push("billing");
  // Turning the calendar link off stays open, like notifications.
  if ((path === "/calendar" || path.startsWith("/calendar/")) && m !== "DELETE") need.push("calendar-sync");
  if (path === "/data/grades") need.push("live-grades");
  // Leaving a leaderboard stays open, like turning notifications off.
  if (path.startsWith("/leaderboard/") && m !== "DELETE") need.push("leaderboard");
  return need;
}
