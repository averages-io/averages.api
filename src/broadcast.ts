// students@averages.io: an email to it goes to every verified Averages email (src/emailList.ts), from
// no-reply@averages.io. Only the addresses in STUDENTS_LIST_SENDERS can use it, and only with a DKIM signature from
// averages.io (Resend signs them), checked here: the From line alone can be typed by anyone.
// A subject starting "TEST:" goes only back to the sender, as students would see it.

export const LIST_ADDRESS = "students@averages.io";
export const DEFAULT_SENDERS = ["help@averages.io", "martin.volkov@averages.io"];
export const SIGNING_DOMAIN = "averages.io";
export const MAX_RAW_BYTES = 1_000_000;
export const FOOTER_TEXT = "This address doesn't receive replies. Questions? Email help@averages.io.";

/* ── bytes and headers ─────────────────────────────────────────────────── */

/** Bytes as a string, one character per byte (so nothing is lost before hashing). */
export function latin1(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return s;
}
function bytesOf(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export interface RawHeader { name: string; raw: string }   // raw: "Name: value" as sent, folded lines kept, no final CRLF

/** The header lines (in order, top first) and the body, with every line ending made CRLF. */
export function splitMessage(raw: string): { headers: RawHeader[]; body: string } {
  const s = raw.replace(/\r?\n/g, "\r\n");
  const end = s.indexOf("\r\n\r\n");
  const head = end < 0 ? s : s.slice(0, end), body = end < 0 ? "" : s.slice(end + 4);
  const headers: RawHeader[] = [];
  for (const line of head.split("\r\n")) {
    if (/^[ \t]/.test(line) && headers.length) headers[headers.length - 1].raw += "\r\n" + line;
    else if (line.includes(":")) headers.push({ name: line.slice(0, line.indexOf(":")).trim().toLowerCase(), raw: line });
  }
  return { headers, body };
}
export const valueOf = (h: RawHeader) => h.raw.slice(h.raw.indexOf(":") + 1).replace(/\r\n[ \t]/g, " ").trim();
export const firstHeader = (hs: RawHeader[], name: string) => { const h = hs.find((x) => x.name === name); return h ? valueOf(h) : ""; };

/** "Sam <sam@example.com>" or "sam@example.com" → "sam@example.com" (lowercase), or "" for anything else (two addresses too). */
export function addressIn(from: string): string {
  const angle = from.match(/<([^<>\s]+@[^<>\s]+)>/g);
  if (angle) return angle.length === 1 ? angle[0].slice(1, -1).toLowerCase() : "";
  const bare = from.trim().match(/^[^\s<>,;"]+@[^\s<>,;"]+$/);
  return bare ? bare[0].toLowerCase() : "";
}

/* ── DKIM (RFC 6376), rsa-sha256 only ──────────────────────────────────── */

export function tagsOf(v: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of v.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).replace(/\s+/g, "");
  }
  return out;
}
function canonHeader(h: RawHeader, relaxed: boolean): string {
  if (!relaxed) return h.raw;
  const i = h.raw.indexOf(":");
  const value = h.raw.slice(i + 1).replace(/\r\n/g, "").replace(/[ \t]+/g, " ").trim();
  return h.raw.slice(0, i).trim().toLowerCase() + ":" + value;
}
export function canonBody(body: string, relaxed: boolean): string {
  let b = body;
  if (relaxed) b = b.split("\r\n").map((l) => l.replace(/[ \t]+/g, " ").replace(/ $/, "")).join("\r\n");
  b = b.replace(/(\r\n)*$/, "");
  if (relaxed) return b.length ? b + "\r\n" : "";
  return b + "\r\n";
}
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function sha256b64(data: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytesOf(data)));
  return btoa(String.fromCharCode(...d));
}

/** The public key text for selector._domainkey.domain (TXT), over DNS-over-HTTPS. */
export type KeyLookup = (name: string) => Promise<string | null>;
export const dohKey: KeyLookup = async (name) => {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`, { headers: { accept: "application/dns-json" } });
  if (!r.ok) return null;
  const j = (await r.json()) as { Answer?: { type: number; data: string }[] };
  const txt = (j.Answer ?? []).filter((a) => a.type === 16).map((a) => a.data.replace(/"\s*"/g, "").replace(/^"|"$/g, ""));
  return txt.find((t) => /(^|;)\s*p=/.test(t)) ?? null;
};

/**
 * Headers an email may have only once (RFC 5322). A second copy is refused: a signature covers the last one (read
 * from the bottom up), while the sender and subject are read from the first, so an extra From or Subject added on top
 * of a signed averages.io email would otherwise go out to every student under an allowed sender's name.
 */
export const ONCE_HEADERS = ["from", "sender", "reply-to", "to", "cc", "subject", "date", "message-id", "mime-version", "content-type", "content-transfer-encoding"];

/** Whether the message carries a valid DKIM signature from `domain` (or one of its subdomains) covering From and Subject. */
export async function dkimPasses(raw: string, domain: string, lookup: KeyLookup = dohKey, now = Date.now()): Promise<{ pass: boolean; why: string }> {
  const { headers, body } = splitMessage(raw);
  if (ONCE_HEADERS.some((n) => headers.filter((h) => h.name === n).length > 1)) return { pass: false, why: "duplicate_header" };
  const sigs = headers.filter((h) => h.name === "dkim-signature");
  if (!sigs.length) return { pass: false, why: "no_signature" };
  let why = "no_signature_from_domain";
  for (const sig of sigs) {
    const t = tagsOf(valueOf(sig));
    const d = (t.d ?? "").toLowerCase();
    if (d !== domain && !d.endsWith("." + domain)) continue;
    if (t.v !== "1" || t.a !== "rsa-sha256" || !t.s || !t.bh || !t.b || !t.h) { why = "bad_signature"; continue; }
    if (t.l !== undefined) { why = "partial_body"; continue; }   // a signature over part of the body lets anything be added after it
    if (t.x && Number(t.x) * 1000 < now) { why = "expired"; continue; }
    const signed = t.h.toLowerCase().split(":").filter(Boolean);
    if (!signed.includes("from")) { why = "from_not_signed"; continue; }
    // the subject goes out to every student as written, so it has to be the one that was signed too
    if (headers.some((h) => h.name === "subject") && !signed.includes("subject")) { why = "subject_not_signed"; continue; }
    const [hc, bc] = (t.c ?? "simple/simple").toLowerCase().split("/");
    const hRelaxed = hc === "relaxed", bRelaxed = (bc ?? "simple") === "relaxed";
    if (await sha256b64(canonBody(body, bRelaxed)) !== t.bh) { why = "body_changed"; continue; }
    // each signed name takes that header from the bottom up; one that isn't there is skipped
    const used = new Map<string, number>();
    let data = "";
    for (const name of signed) {
      const all = headers.filter((h) => h.name === name);
      const n = used.get(name) ?? 0;
      used.set(name, n + 1);
      const h = all[all.length - 1 - n];
      if (h) data += canonHeader(h, hRelaxed) + "\r\n";
    }
    data += canonHeader({ name: sig.name, raw: sig.raw.replace(/(\bb=)[^;]*/, "$1") }, hRelaxed).replace(/\r\n$/, "");
    let keyText: string | null = null;
    try { keyText = await lookup(`${t.s}._domainkey.${d}`); } catch { keyText = null; }
    const p = keyText ? tagsOf(keyText).p : "";
    if (!p) { why = "no_key"; continue; }
    try {
      const key = await crypto.subtle.importKey("spki", b64(p), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      if (await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64(t.b), bytesOf(data))) return { pass: true, why: "ok" };
      why = "bad_signature";
    } catch { why = "bad_key"; }
  }
  return { pass: false, why };
}

/* ── MIME: the subject, text and HTML of the email ─────────────────────── */

function decodeQP(s: string): Uint8Array {
  return bytesOf(s.replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
}
function textOf(bytes: Uint8Array, charset: string): string {
  try { return new TextDecoder(charset || "utf-8").decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
}
/** "=?UTF-8?B?...?=" and "=?UTF-8?Q?...?=" words in a header. */
export function decodeWords(v: string): string {
  return v.replace(/(=\?[^?]+\?[BbQq]\?[^?]*\?=)\s+(?==\?)/g, "$1").replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs, enc, txt) => {
    try {
      const bytes = enc.toUpperCase() === "B" ? b64(txt) : decodeQP(txt.replace(/_/g, " "));
      return textOf(bytes, cs);
    } catch { return txt; }
  });
}
function params(v: string): { type: string; p: Record<string, string> } {
  const [type, ...rest] = v.split(";");
  const p: Record<string, string> = {};
  for (const r of rest) { const i = r.indexOf("="); if (i > 0) p[r.slice(0, i).trim().toLowerCase()] = r.slice(i + 1).trim().replace(/^"|"$/g, ""); }
  return { type: type.trim().toLowerCase(), p };
}
function walk(headers: RawHeader[], body: string, out: { text?: string; html?: string }, depth = 0): void {
  if (depth > 8) return;
  const ct = params(firstHeader(headers, "content-type") || "text/plain");
  if (/^attachment/i.test(firstHeader(headers, "content-disposition"))) return;
  if (ct.type.startsWith("multipart/") && ct.p.boundary) {
    const marker = "--" + ct.p.boundary;
    const parts = body.split(new RegExp(`(?:^|\\r\\n)${marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?[ \\t]*(?=\\r\\n|$)`));
    for (const part of parts.slice(1)) {
      if (!part.trim()) continue;
      const m = splitMessage(part.replace(/^\r\n/, ""));
      walk(m.headers, m.body, out, depth + 1);
    }
    return;
  }
  if (ct.type !== "text/plain" && ct.type !== "text/html") return;
  const cte = firstHeader(headers, "content-transfer-encoding").toLowerCase();
  const bytes = cte === "base64" ? b64(body.replace(/\s+/g, "")) : cte === "quoted-printable" ? decodeQP(body) : bytesOf(body);
  const s = textOf(bytes, ct.p.charset ?? "utf-8");
  if (ct.type === "text/plain" && out.text === undefined) out.text = s;
  if (ct.type === "text/html" && out.html === undefined) out.html = s;
}
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The email as students get it: subject, text and HTML (attachments and inline pictures left out), with the footer. */
export function readEmail(raw: string): { subject: string; text: string; html: string; messageId: string } {
  const { headers, body } = splitMessage(raw);
  const out: { text?: string; html?: string } = {};
  walk(headers, body, out);
  let html = (out.html ?? "").replace(/<img\b[^>]*\bsrc\s*=\s*["']?cid:[^>]*>/gi, "");
  let text = out.text ?? html.replace(/<(br|\/p|\/div)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
  if (!html) html = `<div>${escapeHtml(text.trim()).replace(/\r?\n/g, "<br>")}</div>`;
  text = text.replace(/\s+$/, "") + "\n\n--\n" + FOOTER_TEXT + "\n";
  const foot = `<hr style="border:none;border-top:1px solid #ddd;margin:24px 0 12px"><p style="color:#777;font-size:12px">${escapeHtml(FOOTER_TEXT)}</p>`;
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, foot + "</body>") : html + foot;
  return { subject: decodeWords(firstHeader(headers, "subject")).trim().slice(0, 300), text, html, messageId: firstHeader(headers, "message-id").slice(0, 300) };
}

/** A Message-ID safe to put back in a header ("<id@host>", nothing that could start another header), or "". */
export function safeMessageId(id: string): string {
  return /^<[^<>\s]{3,250}>$/.test(id) ? id : "";
}

/**
 * Tells the sender how it went, as a reply to the email they sent (same Gmail thread): "Status: Sent" and the numbers.
 * Threading headers that the mail service turns down are dropped and it's sent again, so the answer still arrives.
 */
export async function replyToSender(
  email: { send(m: any): Promise<unknown> },
  m: { from: string; to: string; subject: string; messageId: string; status: string; lines: string[] },
): Promise<void> {
  const subject = (/^re:/i.test(m.subject) ? m.subject : "Re: " + m.subject).slice(0, 300);
  const text = [`Status: ${m.status}`, ...m.lines].join("\n\n") + "\n";
  const base = { to: m.to, from: { email: m.from, name: "Averages.io" }, subject, text };
  const id = safeMessageId(m.messageId);
  if (id) {
    try { await email.send({ ...base, headers: { "In-Reply-To": id, References: id } }); return; }
    catch (err) { console.error("students_list_reply_threading_failed", err); }
  }
  await email.send(base);
}

/** STUDENTS_LIST_SENDERS ("a@x, b@x") or the default pair. */
export function sendersFrom(v: string | undefined): string[] {
  const list = String(v ?? "").split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => /@/.test(s));
  return list.length ? list : DEFAULT_SENDERS;
}

/** "TEST: Hello" → { test: true, subject: "Hello" }. */
export function testSubject(subject: string): { test: boolean; subject: string } {
  const m = subject.match(/^\s*test\s*:\s*/i);
  return m ? { test: true, subject: subject.slice(m[0].length) || "(no subject)" } : { test: false, subject: subject || "(no subject)" };
}
