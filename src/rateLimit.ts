// Rate limits on the API's own routes, as Hono middleware.

import type { MiddlewareHandler } from "hono";
import { DEMO_UID } from "./session.ts";

export interface RateRule {
  name: "signin" | "data" | "send" | "submit" | "push" | "canva" | "canvaPoll" | "canvaBrowse" | "cloud" | "media" | "photos" | "billing" | "emailCode" | "emailVerify" | "translate" | "ask" | "leaderboard" | "links" | "previews" | "csp" | "launch" | "admin" | "blueprints";
  limit: number;
  windowMs: number;
  by: "ip" | "student";
  /** The rule's own optional Workers Rate Limiting binding. */
  binding: string;
}

const MINUTE = 60 * 1000;

export const RATE_RULES: Record<RateRule["name"], RateRule> = {
  // opening it from inside Schoology: a whole class can do it at once from one school address
  launch: { name: "launch", limit: 600, windowMs: MINUTE, by: "ip", binding: "RATE_LIMIT_LAUNCH" },
  signin: { name: "signin", limit: 30, windowMs: MINUTE, by: "ip", binding: "RATE_LIMIT_SIGNIN" },
  admin: { name: "admin", limit: 120, windowMs: MINUTE, by: "ip", binding: "RATE_LIMIT_CANVA_POLL" },
  data: { name: "data", limit: 90, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_DATA" },
  send: { name: "send", limit: 10, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_SEND" },
  submit: { name: "submit", limit: 90, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_SUBMIT" },
  push: { name: "push", limit: 20, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_PUSH" },
  canva: { name: "canva", limit: 30, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_CANVA" },
  canvaPoll: { name: "canvaPoll", limit: 120, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_CANVA_POLL" },
  canvaBrowse: { name: "canvaBrowse", limit: 90, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_CANVA_BROWSE" },
  cloud: { name: "cloud", limit: 60, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_CLOUD" },
  media: { name: "media", limit: 20, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_MEDIA" },
  // classmates' photos (GET /media/peer/...): a class page can show a couple hundred at once; browsers keep them after
  photos: { name: "photos", limit: 400, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_PHOTOS" },
  billing: { name: "billing", limit: 20, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_BILLING" },
  emailCode: { name: "emailCode", limit: 5, windowMs: 10 * MINUTE, by: "student", binding: "RATE_LIMIT_APPLY_CODE" },
  emailVerify: { name: "emailVerify", limit: 20, windowMs: 10 * MINUTE, by: "student", binding: "RATE_LIMIT_APPLY_VERIFY" },
  // Advanced translation's server fallback (src/translate.ts): up to 40 texts a request
  translate: { name: "translate", limit: 20, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_TRANSLATE" },
  // Ask A.I. (src/ask.ts): one model call each; the daily limit is separate
  ask: { name: "ask", limit: 10, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_ASK" },
  // Blueprints' passes and grades (src/blueprints.ts): each answer reads every class from Schoology (ask's binding: the
  // same 10 a minute, counted by name)
  blueprints: { name: "blueprints", limit: 10, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_ASK" },
  // a sync can read 30 turn-in histories, so few a minute (translate's binding: the same 20 a minute, counted by name)
  leaderboard: { name: "leaderboard", limit: 20, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_TRANSLATE" },
  // link previews and their pictures (src/linkPreview.ts): each one is a fetch of another site, so one account can't
  // turn the API into a crawler. A message thread shows a few at a time.
  // the app's CSP reports (POST /csp-report): no session, so per address; a page with many violations sends a burst
  csp: { name: "csp", limit: 30, windowMs: MINUTE, by: "ip", binding: "RATE_LIMIT_SIGNIN" },
  links: { name: "links", limit: 60, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_LINKS" },
  // files' first-page pictures (GET /data/preview): one Schoology request each, kept apart from "data" so scrolling
  // the Files page never uses up what grades and assignments need. The app draws them one at a time.
  previews: { name: "previews", limit: 120, windowMs: MINUTE, by: "student", binding: "RATE_LIMIT_PREVIEW" },
};

function under(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + "/");
}

/** Which rule a request counts against, or null for one that's never limited. */
export function ruleFor(method: string, path: string): RateRule | null {
  if (method === "OPTIONS" || path === "/") return null;
  if ((method === "POST" && path === "/auth/session") || (method === "GET" && path === "/auth/schoology/start")) return RATE_RULES.signin;
  // the admin panel (src/adminRoutes.ts): no student session, so per address
  if (path === "/auth/schoology/admin") return RATE_RULES.signin;
  if (path === "/admin/session" || path === "/admin/switches" || path === "/admin/leaving") return RATE_RULES.admin;
  if (path === "/auth/schoology/launch" || path === "/auth/schoology/launched" || path === "/auth/schoology/continue" || path === "/auth/schoology/callback") return RATE_RULES.launch;
  if (method === "POST" && path === "/email/code") return RATE_RULES.emailCode;
  if (method === "POST" && path === "/email/verify") return RATE_RULES.emailVerify;
  // The email check looks the domain up (DNS)
  if (method === "POST" && path === "/email/check") return RATE_RULES.data;
  // removing the verified email (src/emailList.ts)
  if (method === "DELETE" && path === "/email") return RATE_RULES.data;
  // the owner's list of verified emails: a key, no session, so per address like sign-in
  if (path === "/owner/emails") return RATE_RULES.signin;
  if (method === "POST" && path === "/auth/signout-everywhere") return RATE_RULES.send;
  if (method === "POST" && path === "/csp-report") return RATE_RULES.csp;
  if (under(path, "/links")) return RATE_RULES.links;
  if (path === "/auth/me" || under(path, "/sync")) return RATE_RULES.data;
  if (under(path, "/messages")) return method === "POST" ? RATE_RULES.send : RATE_RULES.data;
  if (method === "POST" && path === "/data/join") return RATE_RULES.send;
  if (method === "GET" && path === "/data/preview") return RATE_RULES.previews;
  if (under(path, "/data")) return RATE_RULES.data;
  if (under(path, "/account")) return method === "GET" ? RATE_RULES.data : RATE_RULES.send;
  if (under(path, "/submit")) return RATE_RULES.submit;
  if (under(path, "/comments")) return method === "POST" ? RATE_RULES.send : RATE_RULES.data;
  if (under(path, "/push")) return method === "GET" && path === "/push/config" ? null : RATE_RULES.push;
  if (method === "GET" && /^\/canva\/exports\/[^/]+$/.test(path)) return RATE_RULES.canvaPoll;
  if (method === "GET" && /^\/canva\/folders\/[^/]+\/items$/.test(path)) return RATE_RULES.canvaBrowse;
  if (under(path, "/canva")) return RATE_RULES.canva;
  if (under(path, "/cloud")) return RATE_RULES.cloud;
  if (method === "GET" && path.startsWith("/media/peer/")) return RATE_RULES.photos;
  if (under(path, "/media")) return RATE_RULES.media;
  if (under(path, "/billing")) return RATE_RULES.billing;
  if (path === "/translate") return RATE_RULES.translate;
  if (path === "/ai/ask") return RATE_RULES.ask;
  if (path === "/ai/perms" || path === "/ai/usage" || path === "/streak") return RATE_RULES.data;
  // a pass is good once, so opening it is only limited per address: a whole class can do it at the same time
  if (path === "/blueprints/open") return RATE_RULES.launch;
  if (path === "/blueprints/grades" || path === "/blueprints/pass") return RATE_RULES.blueprints;
  if (path === "/blueprints/translate") return RATE_RULES.translate;
  if (under(path, "/blueprints")) return RATE_RULES.data;
  if (under(path, "/leaderboard")) return RATE_RULES.leaderboard;
  if (under(path, "/calendar")) return method === "GET" && path.endsWith(".ics") ? null : RATE_RULES.billing;
  return null;
}

/**
 * Sliding-window log per key: the times of the requests let through in the
 * last window. Refused requests aren't recorded, so a client that keeps
 * hammering gets back in as soon as its window clears. Keys are kept in
 * least-recently-used order and the oldest dropped past `maxKeys`.
 */
export class SlidingWindow {
  maxKeys: number;
  hits = new Map<string, number[]>();
  constructor(maxKeys = 5000) {
    this.maxKeys = maxKeys;
  }

  /** Counts one request for `key` if it's under `limit`; otherwise how long until it would be. */
  hit(key: string, limit: number, windowMs: number, now: number): { ok: boolean; retryAfter: number } {
    let times = this.hits.get(key) ?? [];
    this.hits.delete(key); // re-inserted below: most recently used goes last
    const cutoff = now - windowMs;
    let drop = 0;
    while (drop < times.length && times[drop] <= cutoff) drop++;
    if (drop) times = times.slice(drop);
    if (times.length >= limit) {
      this.hits.set(key, times);
      return { ok: false, retryAfter: Math.max(1, Math.ceil((times[0] + windowMs - now) / 1000)) };
    }
    times.push(now);
    this.hits.set(key, times);
    while (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
    return { ok: true, retryAfter: 0 };
  }

  clear(): void {
    this.hits.clear();
  }
}

/** This isolate's counts. */
const memory = new SlidingWindow();

/** Test hook: forget every count. */
export function resetRateLimits(): void {
  memory.clear();
}

/** A Workers Rate Limiting binding. */
interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

function bindingFor(env: unknown, rule: RateRule): RateLimiterBinding | null {
  const e = (env ?? {}) as Record<string, unknown>;
  const candidate = (e[rule.binding] ?? e.RATE_LIMITER) as RateLimiterBinding | undefined;
  return candidate && typeof candidate.limit === "function" ? candidate : null;
}

export interface RateLimitDeps {
  /** The signed-in student's uid for this request, or null (no session, or an invalid one). */
  studentOf: (c: any) => Promise<string | null>;
  /** Defaults to this isolate's shared counts. */
  store?: SlidingWindow;
  now?: () => number;
}

export function rateLimit(deps: RateLimitDeps): MiddlewareHandler {
  const store = deps.store ?? memory;
  const now = deps.now ?? Date.now;
  return async (c, next) => {
    const rule = ruleFor(c.req.method, c.req.path);
    if (!rule) return next();
    const ip = (c.req.header("CF-Connecting-IP") ?? "").trim().slice(0, 64) || "unknown";
    let who = `ip:${ip}`;
    if (rule.by === "student") {
      const uid = await deps.studentOf(c);
      if (uid && uid !== DEMO_UID) who = `u:${uid}`;
    }
    const key = `${rule.name}|${who}`;
    let { ok, retryAfter } = store.hit(key, rule.limit, rule.windowMs, now());
    if (ok) {
      const binding = bindingFor(c.env, rule);
      if (binding) {
        try {
          if (!(await binding.limit({ key })).success) {
            ok = false;
            retryAfter = Math.ceil(rule.windowMs / 1000);
          }
        } catch {
          // The binding misbehaving never blocks anyone; the in-memory count still applied.
        }
      }
    }
    if (ok) return next();
    c.header("Retry-After", String(retryAfter));
    c.header("Cache-Control", "no-store");
    return c.json({ error: "rate_limited" }, 429);
  };
}
