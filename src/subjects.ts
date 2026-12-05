// A subject or another language's word for a class ("math", "inglés", "ciencias") and the words class names use for it
// ("Algebra 2A", "English 101", "Hon Biology"), so a question finds the class without naming it exactly.

const SUBJECTS: [RegExp, RegExp][] = [
  [/^(math|maths|matematicas|matemáticas|mathe|mathématiques|mathematiques|matemática|matematica)$/, /\b(math\w*|algebra|geometry|calc\w*|pre-?calc\w*|statistics|stats|trig\w*|integrated)\b/],
  [/^(english|ingles|inglés|anglais|englisch|ela|lit|literature|literatura|writing)$/, /\b(english|ela|lit\w*|writing|composition|language arts|rhetoric)\b/],
  [/^(science|sciences|ciencia|ciencias|ciências|wissenschaft)$/, /\b(science|bio\w*|chem\w*|physics|earth|environmental|anatomy|physiology|astronomy)\b/],
  [/^(biology|biologia|biología|bio|biologie)$/, /\b(bio\w*)\b/],
  [/^(chemistry|quimica|química|chem|chimie|chemie)$/, /\b(chem\w*)\b/],
  [/^(physics|fisica|física|physique|physik)$/, /\b(physics)\b/],
  [/^(history|historia|histoire|geschichte|social|sociales|socials|civics|government|gov)$/, /\b(history|hist|geog\w*|government|gov|civics|economics|econ|world|apush|social)\b/],
  [/^(geography|geografia|geografía|géographie|geo|geog)$/, /\b(geog\w*|geography)\b/],
  [/^(spanish|español|espanol|espagnol|spanisch)$/, /\b(spanish|español|espanol)\b/],
  [/^(french|frances|francés|français|francais|französisch)$/, /\b(french|français|francais)\b/],
  [/^(pe|gym|fitness|deportes)$/, /\b(pe|physical education|gym|fitness|health)\b/],
  [/^(art|arte|arts)$/, /\b(art|drawing|painting|ceramics|design|studio)\b/],
  [/^(music|musica|música|musique)$/, /\b(music|band|choir|orchestra|chorus)\b/],
];
/** "social studies", "language arts", "educación física": read as one word. */
const PHRASES: [RegExp, string][] = [[/\bsocial studies\b|\bestudios sociales\b/g, "social"], [/\blanguage arts\b/g, "ela"], [/\beducaci[oó]n f[ií]sica\b|\bphysical education\b/g, "pe"]];

/** The classes a subject word in the text stands for (none when it names no subject, or none of the classes fit). */
export function subjectClasses(text: string, classes: string[]): string[] {
  let t = String(text ?? "").toLowerCase();
  for (const [re, w] of PHRASES) t = t.replace(re, w);
  const hits = new Set<string>();
  for (const w of t.split(/[^\p{L}\p{N}]+/u)) {
    if (!w) continue;
    for (const [word, inName] of SUBJECTS) if (word.test(w)) for (const c of classes) if (inName.test(c.toLowerCase())) hits.add(c);
  }
  return classes.filter((c) => hits.has(c));
}
/** Whether the text names a subject at all (so "not in a Math class" is said only when none fits). */
export const namesSubject = (text: string) => { let t = String(text ?? "").toLowerCase(); for (const [re, w] of PHRASES) t = t.replace(re, w); return t.split(/[^\p{L}\p{N}]+/u).some((w) => SUBJECTS.some(([s]) => s.test(w))); };
