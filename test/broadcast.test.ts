// students@averages.io (src/broadcast.ts, handleListEmail in src/index.ts): the DKIM check, reading the email, and who
// can send. Emails are signed here with a test key, the way Resend signs (relaxed/relaxed, rsa-sha256).
// Run: node --experimental-strip-types --import ./test/cf-loader.mjs test/broadcast.test.ts
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { addressIn, canonBody, decodeWords, dkimPasses, readEmail, replyToSender, safeMessageId, sendersFrom, testSubject, FOOTER_TEXT } from "../src/broadcast.ts";
import { handleListEmail } from "../src/index.ts";

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`); }
}
console.log = ((orig) => (...a: unknown[]) => { if (typeof a[0] === "string" && a[0].startsWith('{"event":"students_list"')) return; orig(...a); })(console.log);

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PUB = publicKey.export({ type: "spki", format: "der" }).toString("base64");
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KEYS: Record<string, string> = { "resend._domainkey.averages.io": `p=${PUB}`, "other._domainkey.averages.io": `v=DKIM1; k=rsa; p=${other.publicKey.export({ type: "spki", format: "der" }).toString("base64")}` };
const lookup = async (name: string) => KEYS[name] ?? null;

// ---- a small signer, written from RFC 6376 section 3.4 / 3.5 ----
function relaxedHeader(line: string) {
  const i = line.indexOf(":");
  return line.slice(0, i).trim().toLowerCase() + ":" + line.slice(i + 1).replace(/\r\n/g, "").replace(/[ \t]+/g, " ").trim();
}
function sign(headerLines: string[], body: string, o: { d?: string; s?: string; h?: string; c?: string; extra?: string; key?: any } = {}) {
  const d = o.d ?? "averages.io", s = o.s ?? "resend", h = o.h ?? "from:to:subject:date:message-id", c = o.c ?? "relaxed/relaxed";
  const [hc, bc] = c.split("/");
  const bh = createHash("sha256").update(Buffer.from(canonBody(body, bc === "relaxed"), "latin1")).digest("base64");
  const sigNoB = `DKIM-Signature: v=1; a=rsa-sha256; c=${c}; d=${d}; s=${s};${o.extra ?? ""}\r\n t=1764900000; h=${h};\r\n bh=${bh}; b=`;
  let data = "";
  for (const name of h.split(":")) {
    const line = [...headerLines].reverse().find((l) => l.toLowerCase().startsWith(name + ":"));
    if (line) data += (hc === "relaxed" ? relaxedHeader(line) : line) + "\r\n";
  }
  data += hc === "relaxed" ? relaxedHeader(sigNoB) : sigNoB;
  const b = createSign("RSA-SHA256").update(Buffer.from(data, "latin1")).sign(o.key ?? privateKey, "base64");
  return [sigNoB + b, ...headerLines].join("\r\n") + "\r\n\r\n" + body;
}
const HEAD = (from = "Averages.io Help <help@averages.io>", subject = "Account notice") => [
  `From: ${from}`, "To: students@averages.io", `Subject: ${subject}`, "Date: Fri, 05 Dec 2026 10:00:00 +0000", "Message-ID: <abc123@resend.dev>",
  "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8",
];
const BODY = "Hi everyone,\r\n\r\nWe fixed a problem.   Thanks!\r\n\r\n";

console.log("\nDKIM");
check("a Resend-style signature passes", await dkimPasses(sign(HEAD(), BODY), "averages.io", lookup), { pass: true, why: "ok" });
check("simple/simple passes too", await dkimPasses(sign(HEAD(), BODY, { c: "simple/simple" }), "averages.io", lookup), { pass: true, why: "ok" });
check("bare LF line endings are read as CRLF", await dkimPasses(sign(HEAD(), BODY).replace(/\r\n/g, "\n"), "averages.io", lookup), { pass: true, why: "ok" });
check("folded and spaced headers (relaxed)", await dkimPasses(sign(["From:   Help\r\n <help@averages.io>  ", ...HEAD().slice(1)], BODY), "averages.io", lookup), { pass: true, why: "ok" });
check("a changed body", await dkimPasses(sign(HEAD(), BODY).replace("fixed", "broke"), "averages.io", lookup), { pass: false, why: "body_changed" });
check("a changed From", await dkimPasses(sign(HEAD(), BODY).replace("From: Averages.io Help <help@averages.io>", "From: Averages.io Help <martin.volkov@averages.io>"), "averages.io", lookup), { pass: false, why: "bad_signature" });
check("a changed subject", await dkimPasses(sign(HEAD(), BODY).replace("Subject: Account notice", "Subject: Click this"), "averages.io", lookup), { pass: false, why: "bad_signature" });
check("a second From added on top of a signed email: refused", await dkimPasses("From: evil <help@averages.io>\r\n" + sign(HEAD(), BODY), "averages.io", lookup), { pass: false, why: "duplicate_header" });
check("a second Subject added on top: refused", await dkimPasses("Subject: Click this\r\n" + sign(HEAD(), BODY), "averages.io", lookup), { pass: false, why: "duplicate_header" });
check("a second Content-Type added on top: refused", await dkimPasses("Content-Type: text/html\r\n" + sign(HEAD(), BODY), "averages.io", lookup), { pass: false, why: "duplicate_header" });
check("Subject not signed", await dkimPasses(sign(HEAD(), BODY, { h: "from:to" }), "averages.io", lookup), { pass: false, why: "subject_not_signed" });
check("signed by another domain", await dkimPasses(sign(HEAD(), BODY, { d: "evil.example" }), "averages.io", lookup), { pass: false, why: "no_signature_from_domain" });
check("signed with a key that isn't published there", await dkimPasses(sign(HEAD(), BODY, { s: "other" }), "averages.io", lookup), { pass: false, why: "bad_signature" });
check("a selector with no key", await dkimPasses(sign(HEAD(), BODY, { s: "nokey" }), "averages.io", lookup), { pass: false, why: "no_key" });
check("From not signed", await dkimPasses(sign(HEAD(), BODY, { h: "to:subject" }), "averages.io", lookup), { pass: false, why: "from_not_signed" });
check("a body length (l=) is refused", await dkimPasses(sign(HEAD(), BODY, { extra: " l=10;" }), "averages.io", lookup), { pass: false, why: "partial_body" });
check("expired (x=)", await dkimPasses(sign(HEAD(), BODY, { extra: " x=1000;" }), "averages.io", lookup), { pass: false, why: "expired" });
check("no signature at all", await dkimPasses(HEAD().join("\r\n") + "\r\n\r\n" + BODY, "averages.io", lookup), { pass: false, why: "no_signature" });
check("a lookup that throws", await dkimPasses(sign(HEAD(), BODY), "averages.io", async () => { throw new Error("dns"); }), { pass: false, why: "no_key" });
check("relaxed body: trailing spaces and blank lines", [canonBody("a  b \r\n\r\n\r\n", true), canonBody("", true), canonBody("", false), canonBody("x\r\n\r\n", false)], ["a b\r\n", "", "\r\n", "x\r\n"]);

console.log("\nreading the email");
check("addresses", [addressIn("Help <HELP@averages.io>"), addressIn("help@averages.io"), addressIn("a <a@x.io>, b <b@x.io>"), addressIn("nope")], ["help@averages.io", "help@averages.io", "", ""]);
check("encoded subjects", [decodeWords("=?UTF-8?B?w4lxdWlwbw==?="), decodeWords("=?utf-8?Q?Caf=C3=A9_time?="), decodeWords("=?UTF-8?B?SGVs?= =?UTF-8?B?bG8=?=")], ["Équipo", "Café time", "Hello"]);
check("TEST: subjects", [testSubject("TEST: Hi"), testSubject(" test:Hi"), testSubject("Hi"), testSubject("TEST:")], [{ test: true, subject: "Hi" }, { test: true, subject: "Hi" }, { test: false, subject: "Hi" }, { test: true, subject: "(no subject)" }]);
check("senders", [sendersFrom(undefined), sendersFrom("A@x.io, b@x.io"), sendersFrom("  ")], [["help@averages.io", "martin.volkov@averages.io"], ["a@x.io", "b@x.io"], ["help@averages.io", "martin.volkov@averages.io"]]);
{
  const raw = [
    "From: help@averages.io", "Subject: =?UTF-8?Q?Security_notice_=E2=80=94_please_read?=", "Message-ID: <m1@resend.dev>",
    'Content-Type: multipart/mixed; boundary="mix"', "", "--mix",
    'Content-Type: multipart/alternative; boundary="alt"', "", "--alt",
    "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable", "",
    "Hello=2C students. Caf=C3=A9 =", "time.", "--alt",
    "Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64", "",
    Buffer.from('<html><body><p>Hello, students.</p><img src="cid:logo123"></body></html>').toString("base64"), "--alt--", "",
    "--mix", 'Content-Type: application/pdf; name="x.pdf"', "Content-Disposition: attachment; filename=\"x.pdf\"", "Content-Transfer-Encoding: base64", "", "JVBERi0=", "--mix--", "",
  ].join("\r\n");
  const m = readEmail(raw);
  check("subject, Message-ID", [m.subject, m.messageId], ["Security notice — please read", "<m1@resend.dev>"]);
  check("the text part (quoted-printable, soft breaks)", m.text, `Hello, students. Café time.\n\n--\n${FOOTER_TEXT}\n`);
  check("the HTML part: inline picture taken out, footer before </body>", [m.html.includes("cid:"), m.html.includes("<p>Hello, students.</p>"), /help@averages\.io\.<\/p><\/body>/.test(m.html)], [false, true, true]);
  check("the attachment isn't sent", m.text.includes("JVBERi0") || m.html.includes("JVBERi0"), false);
  const plain = readEmail("From: help@averages.io\r\nSubject: Hi\r\n\r\nLine one\r\n<b>two</b>\r\n");
  check("text only: HTML made from it, escaped", plain.html.startsWith("<div>Line one<br>&lt;b&gt;two&lt;/b&gt;</div>"), true);
}

console.log("\nstudents@averages.io");
const started: any[] = [];
let busy = false;
const LIST = { async startBroadcast(b: any) { if (busy) return { started: false, why: "busy" }; started.push(b); return { started: true, total: 3 }; } };
const sent: any[] = [];
const ENV: any = { EMAIL_LIST: { idFromName: () => "all", get: () => LIST }, EMAIL: { async send(m: any) { sent.push(m); return {}; } } };
function incoming(raw: string, to = "students@averages.io") {
  const bytes = Buffer.from(raw, "latin1");
  const rejected: string[] = [];
  return { msg: { from: "bounce@send.averages.io", to, rawSize: bytes.length, raw: new Response(bytes).body!, setReject(r: string) { rejected.push(r); } }, rejected };
}
{
  let x = incoming(sign(HEAD(), BODY));
  check("an allowed, signed email starts sending", [await handleListEmail(x.msg, ENV, lookup), started.length, started[0]?.sender, started[0]?.subject, started[0]?.test, started[0]?.id], ["started", 1, "help@averages.io", "Account notice", false, "<abc123@resend.dev>"]);
  check("students get it with the footer", started[0].text.endsWith(FOOTER_TEXT + "\n"), true);
  x = incoming(sign(HEAD("martin.volkov@averages.io", "TEST: Account notice"), BODY));
  check("TEST: from the other sender", [await handleListEmail(x.msg, ENV, lookup), started[1]?.test, started[1]?.subject, started[1]?.sender], ["test_started", true, "Account notice", "martin.volkov@averages.io"]);
  x = incoming(HEAD("Help <help@averages.io>").join("\r\n") + "\r\n\r\n" + BODY);
  check("a forged From (no signature): dropped, nothing sent back", [await handleListEmail(x.msg, ENV, lookup), started.length, sent.length, x.rejected], ["dkim_no_signature", 2, 0, []]);
  x = incoming(sign(HEAD("someone@averages.io"), BODY));
  check("an averages.io address that isn't allowed: dropped", [await handleListEmail(x.msg, ENV, lookup), started.length], ["sender_not_allowed", 2]);
  // another averages.io email (signed, from an address that isn't allowed) with an allowed From and a new Subject put on top
  x = incoming("From: Averages.io Help <help@averages.io>\r\nSubject: Read this now\r\n" + sign(HEAD("no-reply@averages.io", "Your code is 123456"), BODY));
  check("a signed email replayed under an allowed sender's name: dropped", [await handleListEmail(x.msg, ENV, lookup), started.length, sent.length], ["dkim_duplicate_header", 2, 0]);
  x = incoming(sign(HEAD("Sam <sam@gmail.com>"), BODY, { d: "gmail.com" }));
  check("another domain: dropped", [await handleListEmail(x.msg, { ...ENV, STUDENTS_LIST_SENDERS: "help@averages.io" }, lookup), started.length], ["sender_not_allowed", 2]);
  x = incoming(sign(HEAD(), BODY), "other@averages.io");
  check("another address: turned down", [await handleListEmail(x.msg, ENV, lookup), x.rejected.length], ["unknown_address", 1]);
  x = incoming(sign(HEAD(), BODY));
  (x.msg as any).rawSize = 2_000_000;
  check("too big: turned down", [await handleListEmail(x.msg, ENV, lookup), x.rejected.length], ["too_large", 1]);
  busy = true;
  x = incoming(sign(HEAD(), BODY));
  check("while one is going out: the sender gets a reply", [await handleListEmail(x.msg, ENV, lookup), sent.length, sent[0]?.to, sent[0]?.subject, sent[0]?.text.split("\n")[0], sent[0]?.headers], ["busy", 1, "help@averages.io", "Re: Account notice", "Status: Not sent", { "In-Reply-To": "<abc123@resend.dev>", References: "<abc123@resend.dev>" }]);
  check("the original subject is kept for the reply (TEST: included)", started[1]?.asSent, "TEST: Account notice");
}

console.log("\nthe reply with the status");
{
  const out: any[] = [];
  const ok = { async send(m: any) { out.push(m); return {}; } };
  await replyToSender(ok, { from: "no-reply@averages.io", to: "help@averages.io", subject: "Account notice", messageId: "<abc@resend.dev>", status: "Sent", lines: ["Sent to 85 of 85 students."] });
  check("a reply in the same thread", [out[0].subject, out[0].text, out[0].headers, out[0].from], ["Re: Account notice", "Status: Sent\n\nSent to 85 of 85 students.\n", { "In-Reply-To": "<abc@resend.dev>", References: "<abc@resend.dev>" }, { email: "no-reply@averages.io", name: "Averages.io" }]);
  out.length = 0;
  await replyToSender(ok, { from: "n@a.io", to: "h@a.io", subject: "RE: hi", messageId: "<abc@resend.dev>", status: "Sent", lines: [] });
  check("no second Re:", out[0].subject, "RE: hi");
  out.length = 0;
  await replyToSender(ok, { from: "n@a.io", to: "h@a.io", subject: "hi", messageId: "<x@y>\r\nBcc: evil@x.com", status: "Sent", lines: [] });
  check("an odd Message-ID: no threading headers (nothing can be added)", [out[0].headers, safeMessageId("<a b@c>"), safeMessageId("abc@c"), safeMessageId("<abc@c.io>")], [undefined, "", "", "<abc@c.io>"]);
  out.length = 0;
  const picky = { async send(m: any) { if (m.headers) throw Object.assign(new Error("no"), { code: "E_VALIDATION_ERROR" }); out.push(m); return {}; } };
  await replyToSender(picky, { from: "n@a.io", to: "h@a.io", subject: "hi", messageId: "<abc@resend.dev>", status: "Sent", lines: [] });
  check("threading headers turned down: sent again without them", [out.length, out[0]?.headers, out[0]?.subject], [1, undefined, "Re: hi"]);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
