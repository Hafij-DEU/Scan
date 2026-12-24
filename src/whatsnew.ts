/** The release list that ships with the app (changelog.json, newest first) and when to show it. */
import changelog from './changelog.json';
import { listDocs } from './store';

export type ChangeKind = 'New' | 'Improved' | 'Fixed' | 'Removed';

export interface Release {
  version: string;
  date: string;
  changes: [ChangeKind, string][];
}

const VERSION_KEY = 'docscan.lastSeenVersion';
const SINCE_KEY = 'docscan.lastSeenSince';
const NEW_TAG_MS = 3 * 24 * 60 * 60 * 1000;
const SHOWN_RELEASES = 4;

/** The installed version and the three releases before it. */
export function releases(): Release[] {
  const all = changelog as unknown as Release[];
  const start = Math.max(0, all.findIndex((r) => r.version === __APP_VERSION__));
  return all.slice(start, start + SHOWN_RELEASES);
}

/**
 * Versions before 0.4.0 did not store which version ran last. They left settings in localStorage, or at least
 * the scan database, which every start creates. Call this before the app opens the database.
 */
async function wasUsedBefore(): Promise<boolean> {
  if (Object.keys(localStorage).some((key) => key.startsWith('docscan.'))) return true;
  if (typeof indexedDB.databases === 'function') {
    return (await indexedDB.databases()).some((d) => d.name === 'docscan');
  }
  return (await listDocs()).length > 0;
}

/**
 * True once, on the first start after an update. Stores the version, and the time from which the NEW tags
 * are counted. A brand-new install only stores them.
 */
export async function isFirstStartAfterUpdate(): Promise<boolean> {
  try {
    const last = localStorage.getItem(VERSION_KEY);
    if (last === __APP_VERSION__) return false;
    // A web view whose database does not answer must not keep the app from opening.
    const timeout = new Promise<boolean>((resolve) => setTimeout(resolve, 1500, false));
    const updated = last !== null || await Promise.race([wasUsedBefore(), timeout]);
    localStorage.setItem(SINCE_KEY, String(Date.now()));
    localStorage.setItem(VERSION_KEY, __APP_VERSION__);
    return updated;
  } catch {
    return false; // storage blocked: the page stays reachable from Settings
  }
}

/** The latest release has red NEW tags for three days after its first start. */
export function showNewTags(): boolean {
  try {
    const age = Date.now() - Number(localStorage.getItem(SINCE_KEY) ?? 0);
    return age >= 0 && age < NEW_TAG_MS;
  } catch {
    return false;
  }
}
