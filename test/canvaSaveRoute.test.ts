// POST /canva/save with a picture: the whole route, from Schoology's attachment to the student's Canva uploads.
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/canvaSaveRoute.test.ts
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
const SECRET = "canva-save-route-secret";
const PIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const ALL = ["design:content:write", "design:meta:read", "profile:read", "asset:read", "asset:write", "folder:read", "folder:write"];
let scopes: string[] | null = ALL;
let folderThere = false, moveRefused = false;
let jobFails = "";
const calls: { method: string; url: string; headers: Headers; body?: any }[] = [];
const canvaStub = {
  accessToken: async () => "CANVA-TOKEN",
  accessTokenWithScope: async (_uid: string, scope: string) => { if (scopes && !scopes.includes(scope)) throw Object.assign(new Error("canva_reconnect_needed"), { name: "CanvaError" }); return "CANVA-TOKEN"; },
  grantedScopes: async () => scopes,
  status: async () => ({ connected: true, name: "Sam" }),
};
const ns = { idFromName: (n: string) => n, get: () => canvaStub, jurisdiction: () => ns };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  calls.push({ method: (init.method ?? "GET").toUpperCase(), url: url.href, headers: new Headers(init.headers), body: init.body });
  if (url.hostname === "api.schoology.com" && url.pathname === "/v1/sections/111/assignments/601") {
    return json({ id: 601, title: "Essay", attachments: { files: { file: [{ id: 5, title: "Summer day.jpg", filename: "Summer day.jpg", filesize: PIC.byteLength, extension: "jpg", download_path: "https://api.schoology.com/v1/attachment/5/source/abc.jpg" }] } } });
  }
  if (url.hostname === "api.schoology.com" && url.pathname.startsWith("/v1/attachment/5/")) return new Response(PIC, { headers: { "Content-Type": "image/jpeg", "Content-Length": String(PIC.byteLength) } });
  if (url.href === "https://api.canva.com/rest/v1/asset-uploads") return json({ job: { id: "J1", status: "in_progress" } });
  if (url.href === "https://api.canva.com/rest/v1/asset-uploads/J1") return json(jobFails ? { job: { id: "J1", status: "failed", error: { code: jobFails, message: "nope" } } } : { job: { id: "J1", status: "success", asset: { id: "A1", type: "image", name: "Summer day.jpg" } } });
  if (url.pathname === "/rest/v1/folders/root/items") return json({ items: folderThere ? [{ type: "folder", folder: { id: "FAFold1", name: "Averages.io" } }, { type: "folder", folder: { id: "FAFother", name: "Averages.io old" } }] : [{ type: "folder", folder: { id: "FAFother", name: "School" } }] });
  if (url.href === "https://api.canva.com/rest/v1/folders" && (init.method ?? "GET") === "POST") return json({ folder: { id: "FAFnew1", name: JSON.parse(String(init.body)).name } });
  if (url.href === "https://api.canva.com/rest/v1/folders/move") return moveRefused ? json({ code: "permission_denied" }, 403) : new Response(null, { status: 204 });
  return json({ error: "unexpected " + url.href }, 500);
}) as typeof fetch;

async function save(body: unknown) {
  const token = await sealSession({ token: "acc-token", tokenSecret: "acc-secret", uid: "123", key: "k", secret: "s", exp: Math.floor(Date.now() / 1000) + 3600 } as any, SECRET);
  const res = await app.fetch(
    new Request("https://api.averages.io/canva/save", { method: "POST", headers: { Cookie: `__Host-averages_session=${token}`, Origin: "https://app.averages.io", "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    { SESSION_SECRET: SECRET, CANVA: ns, CANVA_ASSETS_ENABLED: "1", CANVA_CLIENT_ID: "OC-x", CANVA_CLIENT_SECRET: "y", CANVA_REDIRECT_URI: "https://api.averages.io/canva/callback" } as any,
    { waitUntil() {}, passThroughOnException() {} } as any,
  );
  return { status: res.status, data: (await res.json()) as any };
}

console.log("\nPOST /canva/save: a picture attached to an assignment");
{
  const r = await save({ section: "111", kind: "assignment", parent: "601", file: "5" });
  check("200: saved, and filed in a new Averages.io folder", [r.status, r.data], [200, { saved: "upload", name: "Summer day.jpg", folder: "FAFnew1" }]);
  const mk = calls.find((c) => c.url === "https://api.canva.com/rest/v1/folders" && c.method === "POST");
  check("the folder was made at the top level, named Averages.io", JSON.parse(String(mk?.body)), { name: "Averages.io", parent_folder_id: "root" });
  check("the picture was moved into it", JSON.parse(String(calls.find((c) => c.url.endsWith("/folders/move"))?.body)), { to_folder_id: "FAFnew1", item_id: "A1" });
  const up = calls.find((c) => c.url === "https://api.canva.com/rest/v1/asset-uploads")!;
  check("sent to Canva's asset upload, as the student, with the picture's bytes", [up.method, up.headers.get("Authorization"), up.headers.get("Content-Type"), new Uint8Array(up.body as ArrayBuffer).length], ["POST", "Bearer CANVA-TOKEN", "application/octet-stream", PIC.byteLength]);
  check("named in Asset-Upload-Metadata (base64)", atob(JSON.parse(up.headers.get("Asset-Upload-Metadata") ?? "{}").name_base64 ?? ""), "Summer day.jpg");
  check("then asked Canva how the upload went", calls.some((c) => c.url.endsWith("/asset-uploads/J1")), true);
  check("never imported as a design", calls.some((c) => c.url.includes("/imports")), false);
}
{
  calls.length = 0; folderThere = true;
  const r = await save({ section: "111", kind: "assignment", parent: "601", file: "5" });
  check("the folder already there: used, not made again", [r.data.folder, calls.some((c) => c.url === "https://api.canva.com/rest/v1/folders" && c.method === "POST")], ["FAFold1", false]);
  calls.length = 0; moveRefused = true;
  const r2 = await save({ section: "111", kind: "assignment", parent: "601", file: "5" });
  check("Canva won't move it: still saved (in the uploads), no folder", [r2.status, r2.data.saved, r2.data.folder], [200, "upload", undefined]);
  moveRefused = false;
  calls.length = 0; scopes = ALL.filter((x) => !x.startsWith("folder:"));
  const r3 = await save({ section: "111", kind: "assignment", parent: "601", file: "5" });
  check("no folder permission: still saved, no folder calls", [r3.status, r3.data.folder, calls.some((c) => c.url.includes("/folders"))], [200, undefined, false]);
  scopes = ALL;
}
{
  scopes = ["design:content:write", "design:meta:read", "profile:read"];
  const r = await save({ section: "111", kind: "assignment", parent: "601", file: "5" });
  check("a connection without asset:write: asks to reconnect", [r.status, r.data.error], [409, "canva_reconnect_needed"]);
  scopes = null;
}
{
  jobFails = "import_failed";
  const r = await save({ section: "111", kind: "assignment", parent: "601", file: "5" });
  check("Canva can't read the picture: said as such", [r.status, r.data.error], [422, "canva_invalid_file"]);
  jobFails = "";
}
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
