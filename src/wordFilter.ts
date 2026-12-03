// Profanity, slurs and other harmful words in names students see: a district's sub-domain (<name>.averages.io) and
// its display name (src/admin.ts). The list stays on the server; the panel only hears "unavailable" / "not_allowed".
//
// Two kinds of words:
//   ANYWHERE: blocked inside any name, even run together ("lincolnfuck"), because they're almost never innocent.
//   ALONE:    blocked only as a whole name or a whole part between hyphens/dots ("ass", "sex-ed"), because inside
//             longer words they're everyday ("class", "essex", "canal", "method", "killeen").
// Names are folded first: lower case, look-alike digits and symbols to letters (f0ck, $hit), hyphens and dots dropped,
// and a letter said three or more times counted once too (fuuuck).

const ANYWHERE = [
  "fuck", "fck", "phuck", "shit", "cunt", "bitch", "biatch", "bastard", "whore", "slut", "dildo", "porn", "pussy",
  "penis", "vagina", "boner", "blowjob", "handjob", "jizz", "orgasm", "erotic", "hentai", "xxx", "boob", "cumshot",
  "nigger", "nigga", "faggot", "fagot", "kike", "chink", "wetback", "beaner", "tranny", "retard", "spastic",
  "nazi", "hitler", "kkk", "jihad", "terrorist", "genocide", "suicide", "selfharm", "killyourself",
  "murder", "molest", "pedophile", "paedo", "incest", "rapist", "bestiality", "cocaine", "heroin", "methlab",
  "motherf", "wank", "twat", "douche", "skank", "smegma", "anilingus",
];

const ALONE = [
  "ass", "arse", "asses", "sex", "sexy", "tit", "tits", "titty", "cum", "anal", "anus", "cock", "dick", "dik", "fag", "fuk",
  "hoe", "hoes", "rape", "raped", "pedo", "spic", "coon", "gook", "nude", "nudes", "naked", "kill", "killer", "die",
  "hate", "damn", "hell", "crap", "piss", "weed", "drugs", "meth", "crack", "nsfw", "69", "420", "666", "butt", "balls",
  "kys", "isis", "heil", "milf", "semen", "prick", "thot",
];

/** Real words and places that contain an ANYWHERE word, taken out before checking. */
const ALLOWED = ["scunthorpe", "matsushita", "shitake", "shiitake", "penistone", "therapist", "therapists"];

const LOOK: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g", "$": "s", "@": "a", "!": "i", "+": "t" };

/** Lower case, look-alike digits and symbols as letters, only a-z kept. */
function fold(s: string, oneAsL: boolean): string {
  return s.toLowerCase().replace(/[01345789$@!+]/g, (ch) => (ch === "1" && oneAsL ? "l" : LOOK[ch])).replace(/[^a-z]/g, "");
}
/** A letter three or more times in a row, as one ("fuuuck" → "fuck") or two ("asss" → "ass"). Doubles stay ("bonner"). */
const runs = (s: string) => [s, s.replace(/(.)\1{2,}/g, "$1"), s.replace(/(.)\1{2,}/g, "$1$1")];

function hasAnywhere(folded: string): boolean {
  let s = folded;
  for (const ok of ALLOWED) s = s.split(ok).join("");
  return runs(s).some((v) => ANYWHERE.some((w) => v.includes(w)));
}

/** Whether a name (a sub-domain, or a display name like "Lincoln.hs") has profanity or harmful language in it. */
export function isHarmfulName(name: string): boolean {
  const raw = String(name ?? "").trim();
  if (!raw) return false;
  const rawParts = raw.toLowerCase().split(/[-.\s_]+/).filter(Boolean);
  // numbers on their own ("69", "420"), before folding turns digits into letters
  if (rawParts.some((p) => ALONE.includes(p))) return true;
  for (const oneAsL of [false, true]) {
    if (hasAnywhere(fold(raw, oneAsL))) return true;
    // whole parts ("sex-ed" → "sex", "ed") and the whole name ("ass")
    for (const p of [...rawParts.map((x) => fold(x, oneAsL)), fold(raw, oneAsL)]) {
      if (p && runs(p).some((v) => ALONE.includes(v))) return true;
    }
  }
  return false;
}
