// Opened from inside Schoology: checks that the note Schoology sends with it (a SAML packet) is really Schoology's.
//
// Schoology only opens an app that's installed, so a real note for Averages.io means the student's district (or school)
// has it. It says which student and which school; Schoology's own sign-in (OAuth) then still proves who they are.
//
// What's checked, and nothing is read before it is:
//   - the signature, with Schoology's certificate (never the one inside the note)
//   - that what's read is exactly what was signed: one Response, one Assertion, ids used once, no other XML tricks
//   - that the note is for Averages.io (our consumer key), not one Schoology made for another app
//   - its time window (about five minutes)
//
// The XML reader below only takes what these notes hold. Anything else (a DOCTYPE, comments, CDATA, processing
// instructions, unknown entities) is refused.

/** Schoology's public certificate, from its own PHP SDK (github.com/schoology/schoology_php_sdk, app.schoology.com.crt), good until 2032-02-27. */
export const SCHOOLOGY_CERT = "MIICSTCCAbICCQC4iB6PJ+OYjzANBgkqhkiG9w0BAQUFADBpMQswCQYDVQQGEwJVUzERMA8GA1UECAwITmV3IFlvcmsxETAPBgNVBAcMCE5ldyBZb3JrMRgwFgYDVQQKDA9TY2hvb2xvZ3ksIEluYy4xGjAYBgNVBAMMEWFwcC5zY2hvb2xvZ3kuY29tMB4XDTIyMDMwMTIxMzYzN1oXDTMyMDIyNzIxMzYzN1owaTELMAkGA1UEBhMCVVMxETAPBgNVBAgMCE5ldyBZb3JrMREwDwYDVQQHDAhOZXcgWW9yazEYMBYGA1UECgwPU2Nob29sb2d5LCBJbmMuMRowGAYDVQQDDBFhcHAuc2Nob29sb2d5LmNvbTCBnzANBgkqhkiG9w0BAQEFAAOBjQAwgYkCgYEA1lH4ZAusYZAmNXP7VQa/il5/r7s9nIWeJO7zC/eg3hm7X/fvk0VFL1WTA9JVcJqr2GT5yJYjnRLGR2snTsCeonE8C/iCyOlBDlEe8Wbj79qV1PKy8GnB4UEXrTAbieKJCwTiXd6XGVSe5rbV75AAUqcKQOGc41U6sbx4u09QoHsCAwEAATANBgkqhkiG9w0BAQUFAAOBgQBgcjwiN2PE2VfmGYAfbIbg4g9hh563vCe0TP1jdrLUoSRkbAdWPCLOTjt8RN3N+Jk9skx37HI4kiWmOt+cKsVXqDLFnlO82imlmVYkG8x/bAni2z3hREkWrzRmQdSaO6Lf05p2CLI/TMIBcNc1+sHRje73aZn37Dvh6L+NAWs/iw==";

export const LAUNCH_COOKIE = "averages_sgy_launch";
export const LAUNCH_PURPOSE = "schoology-launch";
/** How long after opening it from Schoology a student has to press Continue. */
export const LAUNCH_TTL_SECONDS = 10 * 60;
/** Notes are a few KB; a form field is a third bigger than what it holds. */
export const LAUNCH_MAX_BYTES = 64 * 1024;
/** Clocks may differ this much. */
const SKEW_MS = 2 * 60_000;
const MAX_NODES = 400, MAX_DEPTH = 24;

const NS = { p: "urn:oasis:names:tc:SAML:2.0:protocol", a: "urn:oasis:names:tc:SAML:2.0:assertion", ds: "http://www.w3.org/2000/09/xmldsig#" } as const;
const C14N = "http://www.w3.org/2001/10/xml-exc-c14n#", ENVELOPED = NS.ds + "enveloped-signature";
const SIGNATURES: Record<string, string> = { [NS.ds + "rsa-sha1"]: "SHA-1", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256": "SHA-256" };
const DIGESTS: Record<string, string> = { [NS.ds + "sha1"]: "SHA-1", "http://www.w3.org/2001/04/xmlenc#sha256": "SHA-256" };

/** Why a note was refused. launch_expired: it was real but too old. launch_other_app: real, but made for another app. */
export type LaunchCode = "launch_invalid" | "launch_expired" | "launch_other_app";
export class LaunchError extends Error {
  code: LaunchCode;
  /** For the log: what didn't fit. Never anything about the student. */
  why: string;
  constructor(code: LaunchCode, why: string) { super(code); this.name = "LaunchError"; this.code = code; this.why = why; }
}
const bad = (why: string): never => { throw new LaunchError("launch_invalid", why); };

/* ── A small, strict XML reader ─────────────────────────────────────── */

interface El {
  prefix: string; local: string; uri: string;
  attrs: { name: string; prefix: string; local: string; uri: string; value: string }[];
  /** Every prefix in use here ("" is the default one). */
  scope: Record<string, string>;
  kids: (El | string)[];
}
const QNAME = /^(?:([A-Za-z_][\w.-]*):)?([A-Za-z_][\w.-]*)$/;

function text(raw: string, attr: boolean): string {
  if (raw.includes("<")) bad("xml_text");
  const s = attr ? raw.replace(/[\t\n]/g, " ") : raw;
  return s.replace(/&([^;&]{0,12});?/g, (whole, e: string) => {
    if (!whole.endsWith(";")) bad("xml_entity");
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (Object.hasOwn(named, e)) return named[e];
    const m = /^#(?:x([0-9a-fA-F]{1,6})|([0-9]{1,7}))$/.exec(e);
    const n = m ? (m[1] ? parseInt(m[1], 16) : parseInt(m[2], 10)) : -1;
    if (n < 0 || n > 0x10ffff || (n < 32 && n !== 9 && n !== 10 && n !== 13) || (n >= 0xd800 && n <= 0xdfff)) bad("xml_entity");
    return String.fromCodePoint(n);
  });
}

export function parseXml(source: string): El {
  const s = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let i = 0, count = 0;
  const decl = /^\s*<\?xml\s[^<>?]*\?>/.exec(s);
  if (decl) i = decl[0].length;
  const stack: El[] = [];
  let root: El | null = null;
  while (i < s.length) {
    if (s[i] !== "<") {
      const end = s.indexOf("<", i), raw = s.slice(i, end < 0 ? s.length : end);
      const top = stack[stack.length - 1];
      if (top) top.kids.push(text(raw, false)); else if (raw.trim()) bad("xml_outside");
      i += raw.length; continue;
    }
    if (s[i + 1] === "/") {
      const m = /^<\/([^\s<>]+)\s*>/.exec(s.slice(i, i + 300)), top = stack.pop();
      if (!m || !top || m[1] !== (top.prefix ? top.prefix + ":" : "") + top.local) return bad("xml_close");
      i += m[0].length; continue;
    }
    if (s[i + 1] === "!" || s[i + 1] === "?") bad("xml_markup");   // DOCTYPE, comments, CDATA, processing instructions
    if (!stack.length && root) bad("xml_roots");
    if (++count > MAX_NODES || stack.length >= MAX_DEPTH) bad("xml_size");
    const tag = /^<([^\s<>/=]+)((?:\s+[^\s<>/=]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/.exec(s.slice(i, i + 20000));
    if (!tag) return bad("xml_tag");
    i += tag[0].length;
    const parent = stack[stack.length - 1], scope: Record<string, string> = Object.assign(Object.create(null), parent ? parent.scope : { xml: "http://www.w3.org/XML/1998/namespace" });
    const raws: [string, string][] = [], seen = new Set<string>();
    for (const a of tag[2].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const name = a[1], value = text(a[2] ?? a[3] ?? "", true);
      if (seen.has(name)) bad("xml_attr_twice");
      seen.add(name);
      if (name === "xmlns") scope[""] = value;
      else if (name.startsWith("xmlns:")) { const p = name.slice(6); if (!value || p === "xml" || p === "xmlns" || !QNAME.test(p)) bad("xml_ns"); scope[p] = value; }
      else raws.push([name, value]);
    }
    const q = QNAME.exec(tag[1]);
    if (!q) return bad("xml_name");
    const uriOf = (p: string): string => { const u = scope[p]; if (u === undefined && p) bad("xml_prefix"); return u ?? ""; };
    const attrs = raws.map(([name, value]) => {
      const m = QNAME.exec(name);
      if (!m) return bad("xml_name");
      const p = m[1] ?? "";
      return { name, prefix: p, local: m[2], uri: p ? uriOf(p) : "", value };
    });
    if (new Set(attrs.map((a) => a.uri + "\n" + a.local)).size !== attrs.length) bad("xml_attr_twice");
    const el: El = { prefix: q[1] ?? "", local: q[2], uri: uriOf(q[1] ?? ""), attrs, scope, kids: [] };
    if (parent) parent.kids.push(el); else root = el;
    if (!tag[3]) stack.push(el);
  }
  if (stack.length || !root) return bad("xml_open");
  return root;
}

const escText = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");
const escAttr = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;").replace(/\t/g, "&#x9;").replace(/\n/g, "&#xA;").replace(/\r/g, "&#xD;");
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The exact text that's signed (Exclusive XML Canonicalization 1.0, no comments), leaving out `skip` (the signature itself). */
export function canonical(el: El, skip: El | null = null, shown: Record<string, string> = {}): string {
  const used = new Set([el.prefix, ...el.attrs.filter((a) => a.prefix).map((a) => a.prefix)]);
  const now: Record<string, string> = { ...shown }, decls: string[] = [];
  for (const p of [...used].sort(order)) {
    if (p === "xml") continue;
    const uri = el.scope[p] ?? "";
    if ((now[p] ?? "") === uri) continue;
    now[p] = uri;
    decls.push(` xmlns${p ? ":" + p : ""}="${escAttr(uri)}"`);
  }
  const attrs = [...el.attrs].sort((a, b) => order(a.uri, b.uri) || order(a.local, b.local)).map((a) => ` ${a.name}="${escAttr(a.value)}"`);
  const name = (el.prefix ? el.prefix + ":" : "") + el.local;
  return `<${name}${decls.join("")}${attrs.join("")}>${el.kids.map((k) => (typeof k === "string" ? escText(k) : k === skip ? "" : canonical(k, skip, now))).join("")}</${name}>`;
}

const isEl = (k: El | string): k is El => typeof k !== "string";
const kids = (el: El, uri: string, local: string): El[] => el.kids.filter((k): k is El => isEl(k) && k.uri === uri && k.local === local);
const one = (el: El, uri: string, local: string): El => { const f = kids(el, uri, local); return f.length === 1 ? f[0] : bad(`${local}_${f.length}`); };
const attr = (el: El, name: string): string => el.attrs.find((a) => a.name === name)?.value ?? "";
const words = (el: El): string => el.kids.map((k) => (typeof k === "string" ? k : bad("not_text"))).join("").trim();
function* all(el: El): Generator<El> { yield el; for (const k of el.kids) if (isEl(k)) yield* all(k); }

/* ── The signature ──────────────────────────────────────────────────── */

function bytes(b64: string, why: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/\s+/g, "");
  if (!clean || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) bad(why);
  try { return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0)); } catch { return bad(why); }
}

/** The public key inside a certificate (DER), as WebCrypto takes it. */
export function keyOfCert(der: Uint8Array): Uint8Array<ArrayBuffer> {
  const read = (at: number) => {
    let len = der[at + 1], head = 2;
    if (len & 0x80) { const n = len & 0x7f; if (n < 1 || n > 3) bad("cert"); len = 0; for (let k = 0; k < n; k++) len = len * 256 + der[at + 2 + k]; head += n; }
    if (!Number.isInteger(len) || at + head + len > der.length) bad("cert");
    return { tag: der[at], body: at + head, end: at + head + len };
  };
  const tbs = read(read(0).body);
  let at = tbs.body;
  if (read(at).tag === 0xa0) at = read(at).end;             // version
  for (let k = 0; k < 5; k++) at = read(at).end;            // serial, algorithm, issuer, dates, subject
  if (read(at).tag !== 0x30) bad("cert");
  return new Uint8Array(der.slice(at, read(at).end));
}

/** Schoology's certificates: the one above, and any in SCHOOLOGY_SAML_CERT (PEM, one or more) for the day they change it. */
export function launchCerts(env: { SCHOOLOGY_SAML_CERT?: string }): string[] {
  const more = [...String(env.SCHOOLOGY_SAML_CERT ?? "").matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)].map((m) => m[1].replace(/\s+/g, ""));
  return [SCHOOLOGY_CERT, ...more];
}

/** Whether `target` is signed by one of these certificates: its own Signature, over exactly itself. */
async function signedBy(target: El, certs: string[]): Promise<boolean> {
  const sigs = kids(target, NS.ds, "Signature");
  if (!sigs.length) return false;
  const sig = sigs.length === 1 ? sigs[0] : bad("signatures");
  const info = one(sig, NS.ds, "SignedInfo"), ref = one(info, NS.ds, "Reference");
  if (attr(one(info, NS.ds, "CanonicalizationMethod"), "Algorithm") !== C14N) bad("c14n");
  const hash = SIGNATURES[attr(one(info, NS.ds, "SignatureMethod"), "Algorithm")] ?? bad("signature_method");
  const digest = DIGESTS[attr(one(ref, NS.ds, "DigestMethod"), "Algorithm")] ?? bad("digest_method");
  const id = attr(target, "ID");
  if (!id || attr(ref, "URI") !== "#" + id) bad("reference");
  const steps = kids(one(ref, NS.ds, "Transforms"), NS.ds, "Transform");
  // exactly these two, with nothing inside them (an InclusiveNamespaces list would change what's signed)
  if (steps.length !== 2 || attr(steps[0], "Algorithm") !== ENVELOPED || attr(steps[1], "Algorithm") !== C14N || steps.some((t) => t.kids.some(isEl))) bad("transforms");
  const enc = new TextEncoder();
  const want = bytes(words(one(ref, NS.ds, "DigestValue")), "digest"), got = new Uint8Array(await crypto.subtle.digest(digest, enc.encode(canonical(target, sig))));
  if (want.length !== got.length || want.some((b, k) => b !== got[k])) return bad("digest");
  const value = bytes(words(one(sig, NS.ds, "SignatureValue")), "signature"), signed = enc.encode(canonical(info));
  for (const cert of certs) {
    try {
      const key = await crypto.subtle.importKey("spki", keyOfCert(bytes(cert, "cert")), { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);
      if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, value, signed)) return true;
    } catch { /* a certificate that can't be read: the next one */ }
  }
  return bad("signature");
}

/* ── The note ───────────────────────────────────────────────────────── */

export interface Launch {
  /** The student's Schoology id. */
  uid: string;
  /** Their school's Schoology address. */
  domain: string;
  /** Everything else the note says, for the admin check page only (src/adminCheck.ts). */
  x?: [string, string][];
}
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const time = (v: string): number => (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v) ? Date.parse(v) : NaN);

/**
 * The student and school in a note from Schoology (the SAMLResponse form field), or a LaunchError.
 * `consumerKey` is ours: Schoology names the app the note is for by its consumer key.
 */
export async function readLaunch(field: unknown, opts: { consumerKey: string; certs: string[]; now?: number; everything?: boolean }): Promise<Launch> {
  if (typeof field !== "string" || !field || field.length > LAUNCH_MAX_BYTES) return bad("size");
  let xml = "";
  try { xml = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes(field, "base64")); } catch (e) { if (e instanceof LaunchError) throw e; bad("utf8"); }
  const root = parseXml(xml);
  if (root.uri !== NS.p || root.local !== "Response") bad("root");
  const assertion = one(root, NS.a, "Assertion");
  // one assertion anywhere, and no id twice: nothing can stand in for what was signed
  const nodes = [...all(root)], ids = nodes.flatMap((n) => n.attrs.filter((a) => /^(xml:)?id$/i.test(a.name)).map((a) => a.value));
  if (nodes.filter((n) => n.local === "Assertion").length !== 1 || new Set(ids).size !== ids.length) bad("ids");
  // both signatures when there are two; at least one either way. Everything read below is inside the assertion.
  const whole = await signedBy(root, opts.certs), part = await signedBy(assertion, opts.certs);
  if (!whole && !part) bad("unsigned");

  // for us: the audience (or the name's qualifier) is our consumer key. Not the address it was sent to: any app can name any address.
  const cond = one(assertion, NS.a, "Conditions"), names = kids(one(assertion, NS.a, "Subject"), NS.a, "NameID");
  const audiences = kids(cond, NS.a, "AudienceRestriction").flatMap((r) => kids(r, NS.a, "Audience").map(words));
  const forUs = [...audiences, ...names.map((n) => attr(n, "SPNameQualifier"))].filter(Boolean);
  if (!opts.consumerKey || !forUs.includes(opts.consumerKey)) throw new LaunchError("launch_other_app", forUs.map((v) => (/^[0-9a-f]{40}$/i.test(v) ? "another key" : /^https?:/i.test(v) ? "an address" : `${v.length} characters`)).join(", ") || "nothing");

  const now = opts.now ?? Date.now(), from = attr(cond, "NotBefore"), until = time(attr(cond, "NotOnOrAfter"));
  if (!Number.isFinite(until) || (from && !Number.isFinite(time(from)))) bad("times");
  if (now >= until + SKEW_MS || (from && now < time(from) - SKEW_MS)) throw new LaunchError("launch_expired", now >= until ? "old" : "early");

  const values = (name: string) => kids(assertion, NS.a, "AttributeStatement").flatMap((s) => kids(s, NS.a, "Attribute")).filter((a) => attr(a, "Name") === name).flatMap((a) => kids(a, NS.a, "AttributeValue").map(words));
  const single = (name: string): string => { const v = values(name); return v.length === 1 ? v[0] : bad(`${name}_${v.length}`); };
  const uid = single("uid"), raw = single("domain").toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  if (!/^[0-9]{1,20}$/.test(uid)) bad("uid");
  if (!HOST.test(raw)) bad("domain");
  const who: Launch = { uid, domain: raw === "schoology.com" || raw === "www.schoology.com" ? "app.schoology.com" : raw };
  // read from the signed part, like the rest; short enough for a cookie
  if (opts.everything) {
    const named = kids(assertion, NS.a, "AttributeStatement").flatMap((s) => kids(s, NS.a, "Attribute"));
    who.x = named.slice(0, 20).map((a) => [attr(a, "Name").slice(0, 40), kids(a, NS.a, "AttributeValue").map(words).join(" | ").slice(0, 80)]);
  }
  return who;
}

/** What the sealed cookie holds between opening it and Continue. */
export const validLaunch = (v: unknown): v is Launch => { const l = v as Launch; return !!l && typeof l.uid === "string" && /^[0-9]{1,20}$/.test(l.uid) && typeof l.domain === "string" && HOST.test(l.domain); };
export const launchCookie = (value: string, secure: boolean): string =>
  [`${LAUNCH_COOKIE}=${value}`, "Path=/auth/schoology", "HttpOnly", ...(secure ? ["Secure"] : []), "SameSite=Lax", `Max-Age=${value ? LAUNCH_TTL_SECONDS : 0}`].join("; ");
