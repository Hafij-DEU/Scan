/**
 * Looks for a newer Reefora Scan once a day. The developer's server is asked first: it asks GitHub with its
 * own key, so GitHub's limit of 60 checks an hour does not apply. GitHub itself is the fallback. Nothing is
 * downloaded here: the pop-up (screens/update.ts) opens the package's address in the browser.
 * Settings › "Check for new versions" turns the daily look off.
 *
 * This file imports nothing, so that tests/update.test.mjs can run it in Node.
 */
const REPO = 'Hafij-DEU/Scan';
const PAGE = `https://github.com/${REPO}/releases/`;
const SOURCES = ['https://app-counter.hafijbd.workers.dev/v1/github', 'https://api.github.com'];
const CHECKED_KEY = 'docscan.updateChecked';
const SKIPPED_KEY = 'docscan.updateSkipped';
const DAY = 24 * 3600_000;
const TAG = /^v?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?$/;

export type System = 'android' | 'linux' | 'windows' | 'browser';

export interface Update {
  version: string;
  /** Up to eight lines of the release notes, as plain text. */
  notes: string[];
  /** The package for this system, or the release page when it has none. */
  url: string;
  isPackage: boolean;
}

const PACKAGES: Record<System, (version: string) => string> = {
  android: (v) => `DocScan-${v}.apk`,
  linux: (v) => `DocScan-${v}-amd64.deb`,
  windows: (v) => `DocScan-${v}-setup-x64.exe`,
  browser: () => '',
};

/** Compares as numbers; a beta of 1.2.0 is older than 1.2.0 itself. */
export function newer(latest: string, current: string): boolean {
  const a = TAG.exec(latest);
  const b = TAG.exec(current);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]);
  return !a[4] && !!b[4];
}

/** The parts of GitHub's answer the pop-up needs. Throws when it is not a finished release. */
export function pick(data: unknown, system: System): Update {
  const release = (data ?? {}) as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; body?: unknown; assets?: unknown };
  const tag = String(release.tag_name ?? '');
  if (!TAG.test(tag) || release.draft || release.prerelease) throw new Error('The answer is not a release');
  const version = tag.replace(/^v/, '');
  // Only this app's own release page: any other address in the answer is ignored.
  const wanted = `${PAGE}download/${tag}/${PACKAGES[system](version)}`;
  const assets = Array.isArray(release.assets) ? release.assets as { browser_download_url?: unknown }[] : [];
  const isPackage = system !== 'browser' && assets.some((a) => a?.browser_download_url === wanted);
  const notes = String(release.body ?? '').split('\n')
    .map((line) => /^\s*[-*] (.+)/.exec(line)?.[1].replace(/\*\*|`/g, '').trim() ?? '')
    .filter(Boolean)
    .slice(0, 8);
  return { version, notes, url: isPackage ? wanted : `${PAGE}tag/${tag}`, isPackage };
}

export interface UpdateOptions {
  current: string;
  system: System;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
}

export function createUpdater({ current, system, storage, fetch, now = Date.now }: UpdateOptions) {
  async function latest(): Promise<Update> {
    let error: unknown;
    for (const source of SOURCES) {
      try {
        // No extra headers: a plain request needs no permission round first.
        const reply = await fetch(`${source}/repos/${REPO}/releases/latest`, { signal: AbortSignal.timeout(15_000) });
        if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
        return pick(await reply.json(), system);
      } catch (e) {
        error = e;
      }
    }
    throw error;
  }

  return {
    /** The newer release, or null. `asked`: the user pressed the button, so the day and "skip" do not matter. */
    async check(asked: boolean): Promise<Update | null> {
      const time = now();
      const checked = Number(storage.getItem(CHECKED_KEY));
      if (!asked && time >= checked && time - checked < DAY) return null;
      const update = await latest();
      storage.setItem(CHECKED_KEY, String(time));
      if (!newer(update.version, current)) return null;
      return !asked && storage.getItem(SKIPPED_KEY) === update.version ? null : update;
    },
    skip(version: string): void {
      storage.setItem(SKIPPED_KEY, version);
    },
  };
}
