// Ask A.I. with no daily limit, only for the Averages.io school (index.ts unlimitedAsk): checked by the school id on the
// student's own Schoology account, never by the address they signed in through. Everyone else keeps the normal limit.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/unlimitedAsk.test.ts
import worker, { forgetSchools, unlimitedAsk, unlimitedSchools } from "../src/index.ts";
import { resetRateLimits } from "../src/rateLimit.ts";
import { sealSession, SESSION_COOKIE } from "../src/session.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

const OURS = "8800001";
const ENV = { UNLIMITED_ASK_SCHOOLS: `${OURS}, 8800002` };
const student = (uid: string, extra: Record<string, unknown> = {}) => ({ uid, key: "k", secret: "s", token: "t", tokenSecret: "s", exp: 9e9, sd: "app.schoology.com", ...extra }) as any;
let asked = 0;
const meFrom = (u: Record<string, unknown> | Error) => async () => { asked++; if (u instanceof Error) throw u; return u; };

console.log("who has no limit");
{
  forgetSchools();
  check("the var: ids only, junk dropped", unlimitedSchools({ UNLIMITED_ASK_SCHOOLS: " 8800001 , abc, , 12;3, 8800002" }), ["8800001", "8800002"]);
  check("var not set: nobody", await unlimitedAsk({}, student("1001"), meFrom({ uid: "1001", school_id: OURS })), false);
  check("var empty: nobody", await unlimitedAsk({ UNLIMITED_ASK_SCHOOLS: "" }, student("1001"), meFrom({ uid: "1001", school_id: OURS })), false);
  check("Schoology says the student is in our school: no limit", await unlimitedAsk(ENV, student("1002"), meFrom({ uid: "1002", school_id: OURS })), true);
  check("in a building listed: no limit", await unlimitedAsk(ENV, student("1003"), meFrom({ uid: "1003", school_id: "5", building_id: "8800002" })), true);
  check("another school, even signed in through app.schoology.com: normal limit", await unlimitedAsk(ENV, student("1004"), meFrom({ uid: "1004", school_id: "123456" })), false);
  check("no school on the account: normal limit", await unlimitedAsk(ENV, student("1005"), meFrom({ uid: "1005" })), false);
  check("Schoology answered for a different account: normal limit", await unlimitedAsk(ENV, student("1006"), meFrom({ uid: "9999", school_id: OURS })), false);
  check("an id that only starts like ours: normal limit", await unlimitedAsk(ENV, student("1007"), meFrom({ uid: "1007", school_id: OURS + "0" })), false);
  asked = 0;
  check("Schoology can't be reached: normal limit", await unlimitedAsk(ENV, student("1008"), meFrom(new Error("down"))), false);
  check("...and that isn't kept: asked again next time", await unlimitedAsk(ENV, student("1008"), meFrom({ uid: "1008", school_id: OURS })), true);
  check("...that time Schoology was asked", asked, 2);
  asked = 0;
  await unlimitedAsk(ENV, student("1002"), meFrom({ uid: "1002", school_id: OURS }));
  check("an answer is kept an hour (Schoology not asked again)", asked, 0);
  const later = Date.now() + 61 * 60 * 1000;
  check("after an hour it's asked again, and a student who left the school loses it", await unlimitedAsk(ENV, student("1002"), meFrom({ uid: "1002", school_id: "777" }), later), false);
  asked = 0;
  check("the demo: never, and Schoology isn't asked", [await unlimitedAsk(ENV, student("__demo__", { demo: true }), meFrom({ uid: "__demo__", school_id: OURS })), asked], [false, 0]);
  check("Incognito: never", await unlimitedAsk(ENV, student("1010", { inc: true }), meFrom({ uid: "1010", school_id: OURS })), false);
  check("the reviewer's sandbox: never", await unlimitedAsk(ENV, student("r:reviewer"), meFrom({ uid: "r:reviewer", school_id: OURS })), false);
}

console.log("\nthrough the Worker: GET /ai/usage");
{
  forgetSchools();
  const SECRET = "unlimited-ask-test-secret";
  const school: Record<string, string> = { "2001": OURS, "2002": "123" };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    // Schoology's /users/me, answered by which student's key signed it (the uid is in the key here)
    if (url.includes("/users/me")) {
      const auth = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("Authorization") ?? "";
      const uid = /oauth_consumer_key="k(\d+)"/.exec(auth)?.[1] ?? "";
      return new Response(JSON.stringify({ uid, id: uid, school_id: school[uid] ?? "" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    throw new Error(`unexpected call: ${url}`);
  }) as typeof fetch;
  const call = async (uid: string) => {
    resetRateLimits();
    const cookie = `${SESSION_COOKIE}=${await sealSession({ uid, key: `k${uid}`, secret: "s", token: "t", tokenSecret: "s" } as any, SECRET)}`;
    const res = (await worker.fetch(new Request("https://api.averages.io/ai/usage", { headers: { Cookie: cookie, Origin: "https://app.averages.io" } }), { SESSION_SECRET: SECRET, ...ENV } as any, { waitUntil() {}, passThroughOnException() {} } as any)) as Response;
    return res.json() as Promise<any>;
  };
  const ours = await call("2001");
  check("a student in our school: unlimited", ours.unlimited, true);
  const other = await call("2002");
  check("a student in another school: the normal limit, no unlimited flag", [other.unlimited ?? false, typeof other.left, other.limit > 0], [false, "number", true]);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
