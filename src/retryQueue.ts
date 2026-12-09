// Retries through Cloudflare Queues: a send that failed for a passing reason is tried again a little later, instead of being lost.

/** The queue's messages. Short keys: each delivery counts per 64 KB, but small is cheaper to log and read. */
export interface RetryNote {
  title: string;
  body: string;
  url: string;
  tag: string;
}
export type RetryMessage = { k: "push"; obj: string; ep: string; note: RetryNote; at: number };

/** What one try came to. `retryIn`: try again after that many seconds (a "slow down" with its own wait). */
export type RetryOutcome = "done" | "retry" | "drop" | { retryIn: number };

export interface RetryEnv {
  RETRY?: Queue<RetryMessage>;
}

/**
 * Seconds before each try from the queue: 1 min after the first failure, then
 * 5 min, 15 min, 30 min and 1 hour (about two hours in all).
 */
export const RETRY_DELAYS = [60, 300, 900, 1800, 3600] as const;
/** Tries made from the queue before giving up (the queue's own max_retries is higher, as a backstop). */
export const MAX_ATTEMPTS = RETRY_DELAYS.length;
/** A notification older than this isn't news any more (the push itself lives 12 hours). */
export const PUSH_RETRY_MAX_AGE_MS = 3 * 60 * 60 * 1000;

const OBJ_RE = /^[0-9a-f]{64}$/;
const EP_RE = /^[0-9a-f]{32}$/;

/** True for a message this consumer understands; anything else is dropped (and logged). */
export function isRetryMessage(body: unknown): body is RetryMessage {
  if (!body || typeof body !== "object") return false;
  const m = body as Record<string, unknown>;
  if (typeof m.at !== "number" || !Number.isFinite(m.at)) return false;
  if (m.k === "push") {
    const n = m.note as Record<string, unknown> | null;
    return (
      typeof m.obj === "string" && OBJ_RE.test(m.obj) &&
      typeof m.ep === "string" && EP_RE.test(m.ep) &&
      !!n && typeof n === "object" &&
      ["title", "body", "url", "tag"].every((key) => typeof n[key] === "string" && (n[key] as string).length <= 200)
    );
  }
  return false;
}

/** The wait after the queue's try number `attempts` failed (1 = its first try): the next step in RETRY_DELAYS. */
export function delayFor(attempts: number): number {
  const i = Math.max(1, Math.min(RETRY_DELAYS.length - 1, Math.floor(attempts)));
  return RETRY_DELAYS[i];
}

/** A short, stable name for a browser's subscription address, so the address itself never goes on the queue. */
export async function endpointKey(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Puts a retry on the queue, after `delaySeconds` (default: the first delay).
 * Never throws; false when there's no queue or it refused (then the failure
 * stays what it was before Queues: logged).
 */
export async function enqueueRetry(env: RetryEnv, message: RetryMessage, delaySeconds: number = RETRY_DELAYS[0]): Promise<boolean> {
  if (!env.RETRY) return false;
  if (!isRetryMessage(message)) {
    console.error("retry_enqueue_refused", (message as { k?: unknown })?.k ?? "");
    return false;
  }
  try {
    await env.RETRY.send(message, { delaySeconds });
    console.log("retry_queued", message.k);
    return true;
  } catch (error) {
    console.error("retry_enqueue_failed", message.k, error instanceof Error ? error.message : String(error));
    return false;
  }
}

/** The try for each message; the real one in index.ts, fakes in the tests. Returns an outcome and doesn't throw on purpose (a throw counts as "retry"). */
export interface RetryHandlers {
  push(obj: string, ep: string, note: RetryNote, at: number): Promise<RetryOutcome>;
}

/**
 * The Worker's `queue` handler. Every message is settled one by one (ack or
 * retry), so one bad message never makes the queue redeliver the others.
 */
export async function handleRetryBatch(batch: MessageBatch<unknown>, handlers: RetryHandlers, now: number = Date.now()): Promise<void> {
  for (const msg of batch.messages) {
    const body = msg.body;
    if (!isRetryMessage(body)) {
      console.error("retry_bad_message");
      msg.ack();
      continue;
    }
    if (now - body.at > PUSH_RETRY_MAX_AGE_MS) {
      console.log("retry_too_old", body.k);
      msg.ack();
      continue;
    }
    let outcome: RetryOutcome;
    try {
      outcome = await handlers.push(body.obj, body.ep, body.note, body.at);
    } catch (error) {
      console.error("retry_try_failed", body.k, error instanceof Error ? error.message : String(error));
      outcome = "retry";
    }
    if (outcome === "done") {
      console.log("retry_done", body.k, msg.attempts);
      msg.ack();
    } else if (outcome === "drop") {
      console.log("retry_dropped", body.k);
      msg.ack();
    } else if (msg.attempts >= MAX_ATTEMPTS) {
      console.error("retry_gave_up", body.k, msg.attempts);
      msg.ack();
    } else {
      msg.retry({ delaySeconds: typeof outcome === "object" ? Math.max(1, Math.min(3600, Math.round(outcome.retryIn))) : delayFor(msg.attempts) });
    }
  }
}
