// Save to Canva: the Course Materials file a student asked to save, checked before anything is read.

const ID_RE = /^\d{1,24}$/;

export type SaveKind = "assignment" | "document";

export interface SaveFile {
  section: string;
  kind: SaveKind;
  parent: string;
  file: string;
}

/** The file from a request body: ids only, an assignment's or a document's. Null when anything is off. */
export function parseSaveFile(input: unknown): SaveFile | null {
  if (!input || typeof input !== "object") return null;
  const { section, kind, parent, file } = input as Record<string, unknown>;
  if (typeof section !== "string" || typeof parent !== "string" || typeof file !== "string") return null;
  if (!ID_RE.test(section) || !ID_RE.test(parent) || !ID_RE.test(file)) return null;
  if (kind !== "assignment" && kind !== "document") return null;
  return { section, kind, parent, file };
}
