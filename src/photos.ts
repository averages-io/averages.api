/**
 * Schoology profile pictures: which ones Averages.io shows.
 *
 * Only real uploads, on Schoology's picture server in the folder uploads go to (…/pictures/picture-…). That drops the
 * default person and class pictures and school logos by their address. Schoology's built-in avatars (the 8 in its
 * "choose an avatar" picker) are saved into that same folder as a new file each time, so they're told apart by their
 * picture data: the PNG's IDAT chunks, which are the same on every save (the tIME chunk beside them is not).
 *
 * Students' Schoology pictures aren't shown at all (classmates, message search). Faculty's are, and the student's own.
 * Faculty here is whoever runs one of the student's classes (its admins: teachers, co-teachers, aides). Schoology doesn't
 * show a student anyone else's role, so other staff show initials. Faculty pictures are a Plus perk while billing is on
 * (facultyPhotosOn); the student's own is free.
 */

import { hasPlusNow, plusRequired, type PlusEnv } from "./plus.ts";

/** The address of a real uploaded Schoology picture, or "" for anything else. */
export function photoAddress(url: unknown): string {
  if (typeof url !== "string" || url.length > 600) return "";
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "";
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.search || u.hash) return "";
  if (!/(^|\.)schoology\.com$/i.test(u.hostname)) return "";
  if (!/\/pictures\/picture-[A-Za-z0-9_.-]+\.(png|jpe?g|gif|webp)$/i.test(u.pathname)) return "";
  return u.href;
}

/** SHA-256 of each built-in avatar's IDAT data, as Schoology saves it at the profile_reg size (170 x 170). */
export const BUILT_IN_AVATARS = new Set([
  "e53c58fc5bdd5196a2ca61b2c01d39907318aabafa8e569b808e0050b51bfa41",
  "d24abbc38c5823f4051d2c67d81e17fd85721e89e36d02d7581e7ab33ce83ef2",
  "eb2e42f83bb94eb9830751b4751d76b778be929868c8034e5076be20ee4861cd",
  "8ee18d59e76125068bfca7fa546fe5c532c6b4686cbb388a7788414923fadc5b",
  "dfcf63e4cf68223622eeded6b03011b548d23d8f8bb2edf1543c6bf809f0351a",
  "8ff942bd2cbf8a571e24672b070c578c2eff1fa2a980846b343121644534b82b",
  "cc2931a5dd01373664c6c394f5d9303690bc4ca92ce92a6226792eab4ee1ff6d",
  "e0999b310726670872af65f37f997f7b3bf5a6a1274474e544765c3a869955da",
]);

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** A PNG's IDAT chunks joined, or null when it isn't a whole PNG. */
export function pngImageData(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 8 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  const parts: Uint8Array[] = [];
  let total = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 8; i + 8 <= bytes.length; ) {
    const len = view.getUint32(i);
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    if (i + 12 + len > bytes.length) return null;
    if (type === "IDAT") {
      parts.push(bytes.subarray(i + 8, i + 8 + len));
      total += len;
    }
    if (type === "IEND") break;
    i += 12 + len;
  }
  if (!parts.length) return null;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Whether these bytes are one of Schoology's built-in avatars. */
export async function isBuiltInAvatar(bytes: Uint8Array): Promise<boolean> {
  const data = pngImageData(bytes);
  if (!data) return false;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return BUILT_IN_AVATARS.has(Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join(""));
}

const MAX_BYTES = 400_000;
const CHECK_MS = 4000;
const KEEP_S = 30 * 86400;   // an address is one saved file: a new upload or avatar gets a new address
const cacheKey = (href: string) => `https://photo-check.averages.internal/v1?u=${encodeURIComponent(href)}`;
const seen = new Map<string, boolean>();   // results only (never a pending check), per isolate

async function cachedAnswer(href: string): Promise<boolean | null> {
  if (seen.has(href)) return seen.get(href) as boolean;
  try {
    const res: Response | undefined = await (globalThis as any).caches?.default?.match(cacheKey(href));
    if (res) return (await res.text()) === "1";
  } catch {
    /* no cache here (tests, local): check it */
  }
  return null;
}

async function remember(href: string, ok: boolean): Promise<void> {
  if (seen.size >= 500) seen.delete(seen.keys().next().value as string);
  seen.set(href, ok);
  try {
    await (globalThis as any).caches?.default?.put(cacheKey(href), new Response(ok ? "1" : "0", { headers: { "Cache-Control": `max-age=${KEEP_S}` } }));
  } catch {
    /* no cache here: fine */
  }
}

/**
 * A Schoology picture to show, or "": a real upload by its address, and for a PNG, not a built-in avatar by its data.
 * When the picture can't be read, "" (initials) this time and it's checked again next time.
 */
export async function realPhoto(url: unknown, fetcher: typeof fetch = fetch): Promise<string> {
  const href = photoAddress(url);
  if (!href) return "";
  if (!/\.png$/i.test(new URL(href).pathname)) return href;   // the built-in avatars are saved as PNGs
  const known = await cachedAnswer(href);
  if (known !== null) return known ? href : "";
  let bytes: Uint8Array;
  try {
    const res = await fetcher(href, { signal: AbortSignal.timeout(CHECK_MS), redirect: "error" });
    if (!res.ok) return "";
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return "";
    bytes = new Uint8Array(buf);
  } catch {
    return "";
  }
  const ok = !(await isBuiltInAvatar(bytes));
  await remember(href, ok);
  return ok ? href : "";
}

/** Whether this student gets faculty pictures: everyone while billing is off, Plus members while it's on. */
export async function facultyPhotosOn(env: PlusEnv, uid: string, requestUrl: string): Promise<boolean> {
  if (!plusRequired(env)) return true;
  try {
    return await hasPlusNow(env, uid, requestUrl);
  } catch {
    return false;
  }
}
