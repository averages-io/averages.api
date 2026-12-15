// Server-side storage backing "Sync Across Devices." One JSON record per signed-in user.

export interface SyncRecord {
  settings: unknown;
  /**
   * Stamped on every write to this record. Deliberately NOT what the client
   * compares to decide whether to pull — see `settingsUpdatedAt` for that.
   * Kept mainly so a raw look at a stored record (or a future admin view)
   * has an obvious "last touched" field.
   */
  updatedAt: string;
  settingsUpdatedAt: string;
  seen?: SeenLists;
  /** The day (days since 1970, UTC) each seen id was first marked seen. See SEEN_DAYS. */
  seenAt?: SeenDays;
}

export type SeenLists = Partial<Record<(typeof SEEN_KINDS)[number], string[]>>;
export type SeenDays = Partial<Record<(typeof SEEN_KINDS)[number], Record<string, number>>>;
/**
 * Only the last 15 days of seen ids are kept. Anything older counts as seen on every device
 * anyway (the app treats an update, grade, message, assignment or file over 15 days old as not new), so its
 * id is dropped. Something can't be seen before it's posted, so an id marked seen 15+ days ago belongs to
 * something at least that old. Ids that come without a day (older records, the Windowed bell) start today.
 */
export const SEEN_DAYS = 15;
export function dayOf(ms: number = Date.now()): number {
  return Math.floor(ms / 86_400_000);
}
// "s": the New stickers on the pages themselves (each one "page:id", for example "asg:123" or "grd:9@18/20").
export const SEEN_KINDS = ["u", "g", "m", "a", "f", "s"] as const;
export const SEEN_CAP = 300;
/** The New stickers cover every page, so they get more room than one kind of notification. */
export const STICKER_CAP = 600;
function capOf(k: string): number { return k === "s" ? STICKER_CAP : SEEN_CAP; }
const SEEN_ID_RE = /^[A-Za-z0-9_.:-]{1,96}$/;
/**
 * Grades are never stored: the app marks a grade seen at its score ("9@18/20", so a regrade is new again on
 * that device), and only the part before "@" is kept here. The app sends it that way already; this is in case
 * an older page doesn't.
 */
export function seenBase(id: string): string {
  const at = id.indexOf("@");
  return at < 0 ? id : id.slice(0, at);
}

/** Only well-formed lists: the known kinds, ids that look like ids, the newest SEEN_CAP (STICKER_CAP for "s") of each. */
export function cleanSeen(raw: unknown): SeenLists {
  const out: SeenLists = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of SEEN_KINDS) {
    const list = (raw as Record<string, unknown>)[k];
    if (!Array.isArray(list)) continue;
    const ids = [...new Set(list.map((id) => seenBase(String(id))).filter((id) => SEEN_ID_RE.test(id)))];
    if (ids.length) out[k] = ids.slice(-capOf(k));
  }
  return out;
}

/**
 * The stored lists plus new ones: everything seen anywhere stays seen. Past the cap, the ids marked seen
 * longest ago drop off, going by the days given (seenDays), so a device sending a long old list can't
 * push out what another device marked more recently. Without days, the end of the list is the newest.
 */
export function mergeSeen(stored: unknown, incoming: unknown, ...days: unknown[]): SeenLists {
  const a = cleanSeen(stored), b = cleanSeen(incoming), out: SeenLists = {};
  for (const k of SEEN_KINDS) {
    const ids = [...new Set([...(a[k] ?? []), ...(b[k] ?? [])])];
    if (!ids.length) continue;
    const cap = capOf(k);
    if (ids.length <= cap || !days.length) { out[k] = ids.slice(-cap); continue; }
    const at = seenDays({ [k]: ids }, ...days)[k] ?? {};
    const keep = new Set(ids.map((id, i) => ({ id, i, d: at[id] ?? 0 })).sort((x, y) => y.d - x.d || y.i - x.i).slice(0, cap).map((x) => x.id));
    out[k] = ids.filter((id) => keep.has(id));
  }
  return out;
}

/** A day for every seen id: the one given (if it's a sensible day, not in the future), else today. The later of two wins. */
export function seenDays(seen: SeenLists, ...given: unknown[]): SeenDays {
  const today = dayOf(), out: SeenDays = {};
  for (const k of SEEN_KINDS) {
    const ids = seen[k];
    if (!ids || !ids.length) continue;
    const m: Record<string, number> = {};
    // each given day under its id without any score (seenBase), the later one if two land on the same id
    const days = given.map((g) => {
      const raw = g && typeof g === "object" ? (g as Record<string, unknown>)[k] : undefined, out = new Map<string, number>();
      if (raw && typeof raw === "object") for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v !== "number" || !Number.isInteger(v)) continue;
        const b = seenBase(id);
        if (!(out.get(b)! >= v)) out.set(b, v);
      }
      return out;
    });
    for (const id of ids) {
      let best = -1;
      for (const d of days) {
        const v = d.get(id);
        if (typeof v === "number" && v <= today && v > today - 3650 && v > best) best = v;
      }
      m[id] = best >= 0 ? best : today;
    }
    out[k] = m;
  }
  return out;
}
/** The seen ids and their days without anything marked seen more than SEEN_DAYS ago. */
export function pruneSeen(seen: SeenLists, at: SeenDays, today: number = dayOf()): { seen: SeenLists; seenAt: SeenDays } {
  const out: SeenLists = {}, outAt: SeenDays = {};
  for (const k of SEEN_KINDS) {
    const keep = (seen[k] ?? []).filter((id) => (at[k]?.[id] ?? today) >= today - SEEN_DAYS);
    if (keep.length) { out[k] = keep; outAt[k] = Object.fromEntries(keep.map((id) => [id, at[k]?.[id] ?? today])); }
  }
  return { seen: out, seenAt: outAt };
}

/** Minimal shape of a Cloudflare Workers KV namespace binding. */
export interface KVLike {
  get(key: string, type: "json"): Promise<unknown | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** The stored string as it is (null: nothing), for swap. */
  getRaw?(key: string): Promise<string | null>;
  /** Writes value only if the stored string is still `expected`; false when another save got there first. */
  swap?(key: string, expected: string | null, value: string): Promise<boolean>;
}

/** What sync.ts needs from the per-student Durable Object (see syncStore.ts). */
export interface SyncStoreLike {
  getRecord(key: string): Promise<string | null>;
  putRecord(key: string, value: string): Promise<void>;
  swapRecord?(key: string, expected: string | null, value: string): Promise<boolean>;
  deleteRecord(key: string): Promise<void>;
}

export function kvFromSyncStore(getStore: () => SyncStoreLike): KVLike {
  return {
    async get(key) {
      const raw = await getStore().getRecord(key);
      if (raw === null) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null; // a damaged record reads as "nothing saved", same as KV did
      }
    },
    async put(key, value) {
      await getStore().putRecord(key, value);
    },
    async getRaw(key) {
      return getStore().getRecord(key);
    },
    async swap(key, expected, value) {
      const store = getStore();
      if (!store.swapRecord) { await store.putRecord(key, value); return true; }
      return store.swapRecord(key, expected, value);
    },
    async delete(key) {
      await getStore().deleteRecord(key);
    },
  };
}

function syncKey(uid: string): string {
  return `sync:${uid}`;
}

function emptyRecord(): SyncRecord {
  return { settings: null, updatedAt: "", settingsUpdatedAt: "" };
}

export async function loadSyncRecord(kv: KVLike, uid: string): Promise<SyncRecord> {
  return readRecord(await kv.get(syncKey(uid), "json"));
}

/**
 * A synced copy only exists in Classic mode (switching to Incognito deletes it), so it never carries
 * `settingsOptions.syncAcrossDevices`: dropped when read and when saved. A copy that said false (left over from an
 * Incognito round trip on one device) made a device that took it in stop syncing, and the calendar feed leave out
 * the school dates the student added.
 */
export function withoutSyncFlag(settings: unknown): unknown {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return settings;
  const o = (settings as { settingsOptions?: unknown }).settingsOptions;
  if (!o || typeof o !== "object" || Array.isArray(o) || !("syncAcrossDevices" in o)) return settings;
  const { syncAcrossDevices: _drop, ...rest } = o as Record<string, unknown>;
  return { ...(settings as object), settingsOptions: rest };
}

/**
 * Windowed's old uploaded backgrounds are gone (its themes replaced them): a copy's `appearance.background` is dropped
 * when read and when saved, and PUT /sync/settings deletes the picture itself (index.ts). The other appearance fields
 * (accent, theme, bubblyBg) stay.
 */
export function withoutOldBackground(settings: unknown): unknown {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return settings;
  const a = (settings as { appearance?: unknown }).appearance;
  if (!a || typeof a !== "object" || Array.isArray(a) || !("background" in a)) return settings;
  const { background: _drop, ...rest } = a as Record<string, unknown>;
  return { ...(settings as object), appearance: rest };
}

function readRecord(raw: unknown): SyncRecord {
  if (!raw || typeof raw !== "object") return emptyRecord();
  const record = raw as Partial<SyncRecord>;
  // Only these three fields are read back: an old record's `gpaSnapshot` or
  // `gpaHistory` (see the top of this file) is left behind, so the next save
  // writes the record without it.
  return {
    settings: withoutOldBackground(withoutSyncFlag(record.settings ?? null)),
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : "",
    // Missing on any record written before this field existed — that's the
    // exact "old, untimestamped record" case settings.html's pull logic
    // treats as untrustworthy rather than something to adopt. See the
    // field's own comment above.
    settingsUpdatedAt: typeof record.settingsUpdatedAt === "string" ? record.settingsUpdatedAt : "",
    ...(() => { const seen = cleanSeen(record.seen); return pruneSeen(seen, seenDays(seen, record.seenAt)); })(),
  };
}

export async function saveSyncRecord(
  kv: KVLike,
  uid: string,
  record: SyncRecord
): Promise<void> {
  await kv.put(syncKey(uid), JSON.stringify(cleanRecord(record)));
}

/** Exactly these fields, whatever else the object passed in carries. */
function cleanRecord(record: SyncRecord): SyncRecord {
  const seen = cleanSeen(record.seen), kept = pruneSeen(seen, seenDays(seen, record.seenAt));
  return { settings: withoutOldBackground(withoutSyncFlag(record.settings)), updatedAt: record.updatedAt, settingsUpdatedAt: record.settingsUpdatedAt, seen: kept.seen, seenAt: kept.seenAt };
}

/**
 * Read, change, write, as one step: when two saves land together (a seen list from one device and settings
 * from another), the second one starts again from what the first wrote instead of writing over it.
 */
export async function updateSyncRecord(kv: KVLike, uid: string, change: (record: SyncRecord) => SyncRecord): Promise<SyncRecord> {
  const key = syncKey(uid);
  if (kv.getRaw && kv.swap) {
    for (let i = 0; i < 5; i++) {
      const raw = await kv.getRaw(key);
      let parsed: unknown = null;
      if (raw !== null) { try { parsed = JSON.parse(raw); } catch { parsed = null; } }
      const next = cleanRecord(change(readRecord(parsed)));
      if (await kv.swap(key, raw, JSON.stringify(next))) return next;
    }
  }
  const next = cleanRecord(change(await loadSyncRecord(kv, uid)));
  await kv.put(key, JSON.stringify(next));
  return next;
}

export async function deleteSyncRecord(kv: KVLike, uid: string): Promise<void> {
  await kv.delete(syncKey(uid));
}
