// GET /canva/status's `turnIn`: can this Canva connection turn in designs as PDFs?
import app from "../src/index.ts";
import { sealSession } from "../src/session.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
const SECRET = "canva-status-test-secret";
function fakeCanva(state: { connected: boolean; scopes: string[] | null }) {
  const stub = {
    status: async () => ({ connected: state.connected, name: state.connected ? "Sam" : "" }),
    grantedScopes: async () => state.scopes,
  };
  const ns = { idFromName: (n: string) => n, get: () => stub, jurisdiction: () => ns };
  return ns;
}
async function status(env: Record<string, unknown>) {
  const token = await sealSession({ token: "acc-token", tokenSecret: "acc-secret", uid: "123", key: "k", secret: "s", exp: Math.floor(Date.now() / 1000) + 3600 } as any, SECRET);
  const res = await app.fetch(
    new Request("https://api.averages.io/canva/status", { headers: { Cookie: `__Host-averages_session=${token}` } }),
    { SESSION_SECRET: SECRET, CANVA_CLIENT_ID: "OC-x", CANVA_CLIENT_SECRET: "y", CANVA_REDIRECT_URI: "https://api.averages.io/canva/callback", ...env } as any,
    { waitUntil() {}, passThroughOnException() {} } as any
  );
  return (await res.json()) as any;
}
const OLD = ["design:content:write", "design:meta:read", "profile:read"];
check("old connection: reconnect", (await status({ CANVA: fakeCanva({ connected: true, scopes: OLD }) })).turnIn, "reconnect");
check("new connection: ready", (await status({ CANVA: fakeCanva({ connected: true, scopes: [...OLD, "design:content:read"] }) })).turnIn, "ready");
check("scopes unknown: ready (Canva decides)", (await status({ CANVA: fakeCanva({ connected: true, scopes: null }) })).turnIn, "ready");
check("not connected: off", (await status({ CANVA: fakeCanva({ connected: false, scopes: null }) })).turnIn, "off");
check("pictures, old connection: reconnect", (await status({ CANVA: fakeCanva({ connected: true, scopes: OLD }) })).pictures, "reconnect");
check("pictures, asset scopes granted: ready", (await status({ CANVA: fakeCanva({ connected: true, scopes: [...OLD, "asset:read", "asset:write"] }) })).pictures, "ready");
const full = await status({ CANVA: fakeCanva({ connected: true, scopes: OLD }) });
check("rest of the answer unchanged", [full.configured, full.connected, full.name], [true, true, "Sam"]);

// GET /canva/designs: Canva's next-page token goes back to Canva as it is (its tokens have colons between parts)
{
  const TOKEN = "Nzc:Kg:bW9kaWZpZWRfZGVzY2VuZGluZw:YW55:YW55:1e:";
  const stub = { status: async () => ({ connected: true, name: "Sam" }), accessToken: async () => "CANVA_AT" };
  const ns = { idFromName: (n: string) => n, get: () => stub, jurisdiction: () => ns };
  const asked: URL[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any) => {
    const u = new URL(typeof input === "string" ? input : input.url);
    asked.push(u);
    return new Response(JSON.stringify({ items: [], continuation: "NEXT:2" }), { headers: { "Content-Type": "application/json" } });
  }) as any;
  const designs = async (q: string) => {
    const token = await sealSession({ token: "acc-token", tokenSecret: "acc-secret", uid: "123", key: "k", secret: "s", exp: Math.floor(Date.now() / 1000) + 3600 } as any, SECRET);
    const res = await app.fetch(
      new Request("https://api.averages.io/canva/designs?continuation=" + encodeURIComponent(q), { headers: { Cookie: `__Host-averages_session=${token}` } }),
      { SESSION_SECRET: SECRET, CANVA_CLIENT_ID: "OC-x", CANVA_CLIENT_SECRET: "y", CANVA_REDIRECT_URI: "https://api.averages.io/canva/callback", CANVA: ns } as any,
      { waitUntil() {}, passThroughOnException() {} } as any
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  const r = await designs(TOKEN);
  check("designs: a next-page token with colons works", [r.status, r.body.continuation], [200, "NEXT:2"]);
  check("designs: and goes to Canva as it is", asked.some((u) => u.hostname === "api.canva.com" && u.searchParams.get("continuation") === TOKEN), true);
  check("designs: an odd token is still refused", (await designs("<x>")).status, 400);
  globalThis.fetch = realFetch;
}
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
