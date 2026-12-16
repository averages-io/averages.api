// Schoology profile pictures (src/photos.ts): real uploads only, never a default or one of the built-in avatars.
import { BUILT_IN_AVATARS, isBuiltInAvatar, photoAddress, pngImageData, realPhoto, facultyPhotosOn } from "../src/photos.ts";
import { forgetPlus } from "../src/plus.ts";

let passed = 0, failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? passed++ : failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) console.log(`        expected: ${JSON.stringify(want)}\n        actual:   ${JSON.stringify(got)}`);
}

const UP = "https://asset-cdn.schoology.com/system/files/imagecache/profile_reg/pictures/picture-8f53_6b22f728dda53";
/** One of the 8 built-in avatars, exactly as Schoology saved it on a test account. */
const AVATAR = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAKoAAACqCAMAAAAKqCSwAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAEXUExURSZ8sCV7ryuFuEq56E/C8E/C8E/C8E/C8CZ8sCV7ryuFuEq56E/C8E/C8CV7ryuFuEq56E/C8CZ8sCZ8ryV8sCR7ryqFuEm56E7C8E7B8E/C7yx8rjJ8rDF8rDF7rDaFtFO84lfG6lfF6VPD7CR8sHZ8mcR8hMJ8hMJ6hMKMh7/kmL7ymr7xmsDxmYTYx03B8SN8sI18k/N8d/B8ePB6eO6OeeHwgN//geH/gJPfu4x8k+58eO58ee56eOuOet/wgd3/g97/g97/gt//gpPfvPF8ePF6eOLwgOD/gZTfu2x8nLF8ia98iq97ia+LjbDfobHspbLspH3VzCh8ryp8ril8ril7ri+Ft0265lLD7lHD7VDC7v///xVm6J0AAAAOdFJOU/z8/Pv7/PX5/v7+/v739NogWwAAAAFiS0dEXOrYAJcAAAAHdElNRQfqDBAUKAnRTDV4AAABQUlEQVR42u3d1VFDARRF0eAuCUGCu2twd3e3/vtgKICZ+/HeB7B2BauCczKZ5CspLStPvIrKTGMKNTVnk68qk0s+VFRUVFRUVFRUVFRU1J9qyUdrbWvvKETrTJ6az3d198Tq7esfGAw2VEiBOjwyOhZrfGJyajrWzOxcIXnq/EJxMdbS8spqsLX1VKgbi5tbobZ3dvf2Qx0cHqGioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKi/n3qQvE41sny6VmwtfM0qMMXl1exrm9u74LdP6RAzeUfn55jvby+vX8E+0xhKPJ71TJYY1N7Njy/mU2DGs7+KioqKioqKioqKirqv6P+ojO+6uSrqa2rT76GLwRPDo2D4c+uAAAAAElFTkSuQmCC"), (c) => c.charCodeAt(0));

/** The same avatar saved at another time: only the tIME chunk (and its CRC) differs. */
function resaved(png: Uint8Array): Uint8Array {
  const out = png.slice();
  for (let i = 8; i + 8 <= out.length; ) {
    const len = new DataView(out.buffer).getUint32(i);
    if (String.fromCharCode(...out.subarray(i + 4, i + 8)) === "tIME") { out[i + 8 + 6] ^= 0x1f; out[i + 8 + len] ^= 0x5a; }
    i += 12 + len;
  }
  return out;
}
/** A different picture: the avatar with one byte of its picture data changed. */
function other(png: Uint8Array): Uint8Array {
  const out = png.slice();
  for (let i = 8; i + 8 <= out.length; ) {
    const len = new DataView(out.buffer).getUint32(i);
    if (String.fromCharCode(...out.subarray(i + 4, i + 8)) === "IDAT") { out[i + 8 + 10] ^= 0xff; break; }
    i += 12 + len;
  }
  return out;
}

console.log("\naddresses");
check("a real upload, jpeg and png", [photoAddress(UP + ".jpeg"), photoAddress(UP + ".png")], [UP + ".jpeg", UP + ".png"]);
check("defaults, logos and other places: none", [
  photoAddress("https://app.schoology.com/sites/all/themes/schoology_theme/images/user-default.svg"),
  photoAddress("https://app.schoology.com/sites/all/themes/schoology_theme/images/course-default.svg"),
  photoAddress("https://asset-cdn.schoology.com/system/files/imagecache/profile_reg/schoollogos/logo-1_2.png"),
  photoAddress("https://asset-cdn.schoology.com/system/files/imagecache/profile_reg/pictures/"),
  photoAddress("https://asset-cdn.schoology.com/system/files/imagecache/profile_reg/pictures/picture-1.svg"),
], ["", "", "", "", ""]);
check("not https, a port, a login, another host, a query, not text: none", [
  photoAddress("http://asset-cdn.schoology.com/pictures/picture-1.png"),
  photoAddress("https://asset-cdn.schoology.com:8443/pictures/picture-1.png"),
  photoAddress("https://a:b@asset-cdn.schoology.com/pictures/picture-1.png"),
  photoAddress("https://schoology.com.example.net/pictures/picture-1.png"),
  photoAddress("https://asset-cdn.schoology.com/pictures/picture-1.png?x=1"),
  photoAddress("javascript:alert(1)"),
  photoAddress(42),
], ["", "", "", "", "", "", ""]);

console.log("\nbuilt-in avatars");
check("8 known", BUILT_IN_AVATARS.size, 8);
check("the saved avatar: matched", await isBuiltInAvatar(AVATAR), true);
check("saved again later (new tIME): still matched", await isBuiltInAvatar(resaved(AVATAR)), true);
check("a different picture: not", await isBuiltInAvatar(other(AVATAR)), false);
check("not a png, or cut short: not", [await isBuiltInAvatar(new Uint8Array([255, 216, 255, 224, 1, 2])), pngImageData(AVATAR.slice(0, 60))], [false, null]);

console.log("\nrealPhoto");
{
  const asked: string[] = [];
  const serve = (body: Uint8Array | null, status = 200) => (async (u: any) => { asked.push(String(u)); return body ? new Response(body, { status }) : new Response("", { status }); }) as any;
  check("an avatar: none", await realPhoto(UP + "-a.png", serve(AVATAR)), "");
  check("a real png: shown", await realPhoto(UP + "-b.png", serve(other(AVATAR))), UP + "-b.png");
  check("a jpeg isn't downloaded (the avatars are pngs)", [await realPhoto(UP + "-c.jpeg", serve(null, 500)), asked.length], [UP + "-c.jpeg", 2]);
  check("a default by address isn't downloaded either", [await realPhoto("https://app.schoology.com/sites/all/themes/schoology_theme/images/user-default.svg", serve(AVATAR)), asked.length], ["", 2]);
  check("checked once per address", [await realPhoto(UP + "-a.png", serve(other(AVATAR))), await realPhoto(UP + "-b.png", serve(AVATAR)), asked.length], ["", UP + "-b.png", 2]);
  check("Schoology didn't answer: none this time, checked again next time", [await realPhoto(UP + "-d.png", serve(null, 503)), await realPhoto(UP + "-d.png", serve(other(AVATAR)))], ["", UP + "-d.png"]);
  check("couldn't connect: none", await realPhoto(UP + "-e.png", (async () => { throw new Error("down"); }) as any), "");
}

console.log("\nfaculty photos and Plus");
{
  const KEY = "sk_test_" + "a".repeat(24);
  const store = (status: string) => ({ idFromName: (n: string) => n, get: () => ({ status: async () => ({ status }) }), jurisdiction() { return this; } });
  const on = (env: object) => { forgetPlus(); return facultyPhotosOn(env as any, "4242", "https://api.averages.io/data/people"); };
  check("billing switch off: everyone", await on({ FEATURES: { billing: false }, STRIPE_SECRET_KEY: KEY, BILLING: store("canceled") }), true);
  check("billing not set up: everyone", await on({ FEATURES: { billing: true } }), true);
  check("billing on, Plus: yes", await on({ FEATURES: { billing: true }, STRIPE_SECRET_KEY: KEY, BILLING: store("active") }), true);
  check("billing on, no Plus: no", await on({ FEATURES: { billing: true }, STRIPE_SECRET_KEY: KEY, BILLING: store("canceled") }), false);
  check("billing on, store down: no", await on({ FEATURES: { billing: true }, STRIPE_SECRET_KEY: KEY, BILLING: { idFromName: () => 1, get: () => ({ status: async () => { throw new Error("down"); } }), jurisdiction() { return this; } } }), false);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
