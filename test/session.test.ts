/**
 * Tests for sealed sessions.
 *
 * Run: node --experimental-strip-types test/session.test.ts
 *
 * These matter because the session token carries the user's Schoology
 * credentials. A token that can be read, forged, or replayed after expiry is a
 * credential leak, not a bug — so each of those properties gets a test.
 */

import {
  clearSessionCookie,
  clearSessionCookies,
  sessionCookies,
  DEMO_UID,
  isDemoSession,
  isIncognitoSession,
  openSession,
  readCookie,
  sealSession,
  SESSION_TTL_SECONDS,
  sessionCookie,
} from "../src/session.ts";

let passed = 0;
let failed = 0;

function check(name: string, actual: unknown, expected: unknown) {
  if (actual === expected) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}\n        expected: ${expected}\n        actual:   ${actual}`);
  }
}
const checkTrue = (name: string, v: boolean) => check(name, v, true);

const SECRET = "test-secret-do-not-use-in-production";
const CREDS = { key: "consumer-key-abc", secret: "consumer-secret-xyz", uid: "4242" };

console.log("\nround trip");
const token = await sealSession(CREDS, SECRET);
const opened = await openSession(token, SECRET);
check("key survives", opened?.key, CREDS.key);
check("secret survives", opened?.secret, CREDS.secret);
check("uid survives", opened?.uid, CREDS.uid);
checkTrue("has a future expiry", (opened?.exp ?? 0) > Math.floor(Date.now() / 1000));

console.log("\nconfidentiality");
// The whole point: someone holding the token must not be able to read the
// Schoology secret out of it.
checkTrue("secret is not readable in the token", !token.includes(CREDS.secret));
checkTrue("key is not readable in the token", !token.includes(CREDS.key));
checkTrue("uid is not readable in the token", !token.includes(CREDS.uid));

console.log("\nintegrity");
check("wrong signing secret is rejected", await openSession(token, "wrong-secret"), null);

// Flip one character of the ciphertext — AES-GCM's auth tag must catch it.
const [iv, data] = token.split(".");
const flipped = data[10] === "A" ? "B" : "A";
const tampered = `${iv}.${data.slice(0, 10)}${flipped}${data.slice(11)}`;
check("tampered ciphertext is rejected", await openSession(tampered, SECRET), null);

check("garbage is rejected", await openSession("not-a-token", SECRET), null);
check("empty string is rejected", await openSession("", SECRET), null);
check("missing the iv part is rejected", await openSession("onlyonepart", SECRET), null);

console.log("\nexpiry");
// Seal a token, then reopen it with the clock pushed past its lifetime.
const realNow = Date.now;
const shortToken = await sealSession(CREDS, SECRET);
Date.now = () => realNow() + 31 * 24 * 60 * 60 * 1000; // 31 days on, TTL is 30
check("expired token is rejected", await openSession(shortToken, SECRET), null);
Date.now = realNow;
checkTrue("still valid before expiry", (await openSession(shortToken, SECRET)) !== null);

console.log("\ndemo sessions");
/**
 * Regression test for the demo redirect loop.
 *
 * A demo session is sealed with empty key/secret on purpose — there is no
 * Schoology account behind it. `openSession` used to require a non-empty key
 * AND secret on every session, so it rejected every demo token: /auth/me 401'd,
 * the app decided nobody was signed in, and signing in with demo/demo bounced
 * login -> onboarding -> login forever.
 *
 * These four assertions are the whole contract. If any of them fails, demo mode
 * is broken again in exactly that way.
 */
const demoToken = await sealSession({ key: "", secret: "", uid: DEMO_UID }, SECRET);
const demoOpened = await openSession(demoToken, SECRET);
checkTrue("a demo session opens (empty credentials are valid for demo)", demoOpened !== null);
check("demo uid survives", demoOpened?.uid, DEMO_UID);
checkTrue("an opened demo session is recognisable as demo", isDemoSession(demoOpened!));
// The safety property: a demo session must never be able to sign a request.
check("a demo session carries no key", demoOpened?.key, "");
check("a demo session carries no secret", demoOpened?.secret, "");

// Empty credentials stay invalid for a REAL session — the demo fix must not
// have loosened validation for everyone.
check(
  "a non-demo session with blank credentials is still rejected",
  await openSession(await sealSession({ key: "", secret: "", uid: "4242" }, SECRET), SECRET),
  null
);
check(
  "a non-demo session missing only the secret is still rejected",
  await openSession(await sealSession({ key: "abc", secret: "", uid: "4242" }, SECRET), SECRET),
  null
);
// A demo token is still a sealed token — it isn't a bypass.
check("a forged demo token is rejected", await openSession(demoToken, "wrong-secret"), null);
// Demo sessions expire like any other.
const demoNow = Date.now;
Date.now = () => demoNow() + 31 * 24 * 60 * 60 * 1000;
check("an expired demo session is rejected", await openSession(demoToken, SECRET), null);
Date.now = demoNow;

/**
 * The whole chain, end to end, because that's what actually broke.
 *
 * Sealing worked and opening worked in isolation; what failed was the round
 * trip a real demo sign-in makes — POST /auth/session seals a token and sets a
 * cookie, the browser sends that cookie back, and GET /auth/me has to open it
 * again. This walks that path with the real functions: Set-Cookie header ->
 * what a browser would send back -> readCookie -> openSession.
 */
const setCookieHeader = sessionCookie(
  await sealSession({ key: "", secret: "", uid: DEMO_UID }, SECRET)
);
// A browser echoes only the name=value pair, not the attributes.
const sentBack = setCookieHeader.split(";")[0];
const roundTripped = await openSession(
  readCookie(sentBack, "__Host-averages_session") ?? "",
  SECRET
);
checkTrue("demo sign-in survives the full cookie round trip", roundTripped !== null);
check("and /auth/me would see it as demo", roundTripped?.uid, DEMO_UID);

console.log("\nuniqueness");
// Same input, different token every time — a fresh IV per seal. Identical
// ciphertext for identical input would leak that two users share credentials.
const t1 = await sealSession(CREDS, SECRET);
const t2 = await sealSession(CREDS, SECRET);
checkTrue("each seal produces a distinct token", t1 !== t2);

console.log("\ncookie shape");
const cookie = sessionCookie("abc.def");
checkTrue("HttpOnly (JS cannot read the credentials)", cookie.includes("HttpOnly"));
checkTrue("Secure (HTTPS only)", cookie.includes("Secure"));
checkTrue("SameSite set", cookie.includes("SameSite=Lax"));
checkTrue("__Host- cookie (2026-11-23): this host only, no Domain, Path=/", cookie.startsWith("__Host-averages_session=abc.def;") && !/Domain=/i.test(cookie) && cookie.includes("Path=/"));
checkTrue("clearing sets Max-Age=0, also without a Domain", clearSessionCookie(".averages.io").includes("Max-Age=0") && !clearSessionCookie(".averages.io").includes("Domain="));
const all = sessionCookies("abc.def", ".averages.io");
checkTrue("a new session also sets the front door's hint (no token in it) and clears the old names", all[1].startsWith("averages_signed_in=1;") && all[1].includes("Domain=.averages.io") && all.slice(2).every((c) => /^(averages|schoolagy)_session=;.*Domain=\.averages\.io.*Max-Age=0/.test(c)));
checkTrue("ending one clears all five (the home hint too)", clearSessionCookies(".averages.io").length === 5 && clearSessionCookies(".averages.io").every((c) => c.includes("Max-Age=0")));

console.log("\ncookie parsing");
check(
  "reads the right cookie among several",
  readCookie("other=1; schoolagy_session=wanted; another=2", "schoolagy_session"),
  "wanted"
);
check(
  "handles values containing '='",
  readCookie("schoolagy_session=a.b=c", "schoolagy_session"),
  "a.b=c"
);
check("absent cookie is null", readCookie("other=1", "schoolagy_session"), null);
check("no header is null", readCookie(null, "schoolagy_session"), null);

console.log("\nincognito (under 13)");
{
  const inc = await openSession(await sealSession({ ...CREDS, inc: true }, SECRET), SECRET);
  checkTrue("an under-13 session opens with its Incognito flag", !!inc && isIncognitoSession(inc));
  const normal = await openSession(await sealSession(CREDS, SECRET), SECRET);
  check("a normal session isn't Incognito", !!normal && isIncognitoSession(normal), false);
  check("only true counts (a stray value from old code doesn't)", isIncognitoSession({ inc: "yes" as unknown }), false);
}

console.log("\nsign-ins last 15 days (2026-10-30, was 30)");
{
  const now = Math.floor(Date.now() / 1000);
  const DAY = 86400;
  check("the lifetime is 15 days", SESSION_TTL_SECONDS, 15 * DAY);
  const fresh = await openSession(await sealSession(CREDS, SECRET), SECRET);
  checkTrue("a new session ends 15 days from now", !!fresh && Math.abs(fresh.exp - (now + 15 * DAY)) <= 2);
  checkTrue("the cookie is kept 15 days too", /Max-Age=1296000(;|$)/.test(sessionCookie("t")));
  // A cookie sealed before the change: 30 days, and no version stamp.
  const sealOld = async (exp: number) => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SECRET)), { name: "AES-GCM" }, false, ["encrypt"]);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify({ ...CREDS, exp }))));
    const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `${b64(iv)}.${b64(ct)}`;
  };
  const day10 = await openSession(await sealOld(now + 20 * DAY), SECRET); // signed in 10 days ago
  checkTrue("an older sign-in from 10 days ago still works, for 5 more days", !!day10 && Math.abs(day10.exp - (now + 5 * DAY)) <= 2);
  check("an older sign-in from 16 days ago is signed out now", await openSession(await sealOld(now + 14 * DAY), SECRET), null);
  check("an older sign-in from 29 days ago is signed out now", await openSession(await sealOld(now + 1 * DAY), SECRET), null);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
