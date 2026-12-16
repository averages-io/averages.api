// Small helpers used by more than one file. Each one used to be copied into every file that needed it.

/** True when the request is to the local dev server (wrangler dev), where Durable Objects skip the US jurisdiction. */
export function isLocalRequest(requestUrl: string): boolean {
  try {
    const { hostname } = new URL(requestUrl);
    return hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false; // unparseable: treat as production, the safe default
  }
}

/** A response's JSON body, or {} when it isn't JSON. */
export async function readJson(res: Response): Promise<any> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

/** Now, in whole seconds. */
export const nowS = () => Math.floor(Date.now() / 1000);

/** Schoology sends one item as an object and several as an array: always a list. */
export function asArray(value: unknown): Record<string, any>[] {
  if (Array.isArray(value)) return value as Record<string, any>[];
  if (value && typeof value === "object") return [value as Record<string, any>];
  return [];
}

/** A file name's extension, lowercase, without the dot ("" when there isn't one). */
export function extOf(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]{1,8})$/);
  return m ? m[1] : "";
}
