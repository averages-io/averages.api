// Files' first-page pictures: GET /data/preview with the pass GET /data/files hands out (src/index.ts).
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/preview.test.ts
import worker from "../src/index.ts";
import { PREVIEW_MAX_BYTES, previewSources } from "../src/adapt.ts";
import { resetRateLimits, ruleFor } from "../src/rateLimit.ts";
import { SESSION_COOKIE, sealSession, sealValue } from "../src/session.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}

const SECRET = "preview-test-session-secret";
const ENV: any = { SESSION_SECRET: SECRET };
const CTX: any = { waitUntil() {}, passThroughOnException() {} };
const PATH = "https://api.schoology.com/v1/attachment/123/source/abc.pdf";
let upstream: () => Response = () => new Response("%PDF-1.4 made up", { status: 200, headers: { "Content-Type": "application/pdf" } });
const asked: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => { asked.push(String(input instanceof Request ? input.url : input)); return upstream(); }) as typeof fetch;

const cookieFor = async (uid: string) => `${SESSION_COOKIE}=${await sealSession({ token: "t", tokenSecret: "s", key: "k", secret: "s", uid } as any, SECRET)}`;
const pass = (v: unknown) => sealValue(v, SECRET, "file-preview", 3600);
async function get(t: string, uid = "1001") {
  resetRateLimits();
  const res = await worker.fetch(new Request(`https://api.averages.io/data/preview?t=${encodeURIComponent(t)}`, { headers: { Cookie: await cookieFor(uid), Origin: "https://app.averages.io" } }), ENV, CTX);
  return res;
}

console.log("which files get a pass");
{
  const files = (f: any[]) => ({ files: { file: f } });
  const src = previewSources({
    "11": {
      documents: [{ id: "21", attachments: files([{ id: "31", title: "notes.pdf", filename: "notes.pdf", filesize: 2000, download_path: PATH }]) }],
      assignments: [{ id: "22", attachments: files([
        { id: "32", title: "essay.docx", filename: "essay.docx", filesize: 5000, download_path: "https://api.schoology.com/v1/attachment/32/source/x.docx", converted_status: "1", converted_extension: "pdf", converted_download_path: "https://api.schoology.com/v1/attachment/32/conv/x.pdf" },
        { id: "33", title: "photo.png", filename: "photo.png", filesize: 100, download_path: "https://api.schoology.com/v1/attachment/33/source/x.png" },
        { id: "34", title: "huge.pdf", filename: "huge.pdf", filesize: PREVIEW_MAX_BYTES + 1, download_path: "https://api.schoology.com/v1/attachment/34/source/x.pdf" },
        { id: "35", title: "elsewhere.pdf", filename: "elsewhere.pdf", filesize: 10, download_path: "https://example.com/x.pdf" },
      ]) }],
    },
  });
  check("a PDF: its own file; another kind: Schoology's PDF copy", [src.get("document:21:31")?.path, src.get("assignment:22:32")?.path], [PATH, "https://api.schoology.com/v1/attachment/32/conv/x.pdf"]);
  check("no pass: a picture, a file over the size limit, an address that isn't Schoology's", [src.has("assignment:22:33"), src.has("assignment:22:34"), src.has("assignment:22:35")], [false, false, false]);
}

console.log("\nGET /data/preview");
{
  const t = await pass({ u: "1001", p: PATH, z: 2000 });
  const ok = await get(t);
  check("its own PDF, inline, one request to Schoology", [ok.status, ok.headers.get("Content-Type"), ok.headers.get("Content-Disposition")?.startsWith("inline;"), asked.length], [200, "application/pdf", true, 1]);
  check("another student's pass: refused, nothing read", [(await get(t, "2002")).status, asked.length], [403, 1]);
  check("a pass for something else: refused", (await get(await sealValue({ u: "1001", p: PATH, z: 1 }, SECRET, "oauth", 60))).status, 403);
  check("too big: 413, nothing read", [(await get(await pass({ u: "1001", p: PATH, z: PREVIEW_MAX_BYTES + 1 }))).status, asked.length], [413, 1]);
  check("an address that isn't Schoology's: not read", [(await get(await pass({ u: "1001", p: "https://example.com/x.pdf", z: 1 }))).status, asked.length], [502, 1]);
  upstream = () => new Response("slow down", { status: 429, headers: { "Retry-After": "7" } });
  const busy = await get(t);
  check("Schoology says slow down: 429 with how long to wait", [busy.status, busy.headers.get("Retry-After")], [429, "7"]);
}

console.log("\nits own rate limit");
check("previews: their own rule, not the 90 a minute grades and assignments use", [ruleFor("GET", "/data/preview")?.name, ruleFor("GET", "/data/preview")?.limit, ruleFor("GET", "/data/attachment")?.name], ["previews", 120, "data"]);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
