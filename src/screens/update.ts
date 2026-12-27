import { isAndroid, isDesktop, openUrl } from '../platform';
import { settings } from '../settings';
import { errorMessage, h, modal, toast } from '../ui/dom';
import { topScreen } from '../ui/router';
import { createUpdater, type System, type Update } from '../update';

const FIRST_LOOK = 5_000;

const system: System = isAndroid ? 'android' : !isDesktop ? 'browser' : /Windows/.test(navigator.userAgent) ? 'windows' : 'linux';
const updater = createUpdater({
  current: __APP_VERSION__,
  system,
  // Asked for only when needed: blocked storage must not keep the app from opening.
  storage: { getItem: (key) => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  fetch: (url, init) => fetch(url, init),
});
/** The version the pop-up showed since the app started. */
let shown = '';

async function offer(update: Update): Promise<void> {
  shown = update.version;
  const choice = await modal<'skip' | 'later' | 'open'>((done) => h('div', { class: 'dialog', role: 'dialog', 'aria-labelledby': 'update-title' },
    h('h2', { id: 'update-title' }, `Reefora Scan ${update.version} is available`),
    h('p', {}, `You have ${__APP_VERSION__}.`),
    update.notes.length > 0 && h('ul', { class: 'update-notes' }, ...update.notes.map((note) => h('li', {}, note))),
    h('div', { class: 'dialog-actions wrap' },
      h('button', { class: 'text-btn', onclick: () => done('skip') }, 'Skip this version'),
      h('button', { class: 'text-btn', onclick: () => done('later') }, 'Later'),
      h('button', { class: 'text-btn primary', onclick: () => done('open') }, update.isPackage ? 'Download' : 'Open download page'),
    ),
  ), 'later');
  try {
    if (choice === 'skip') updater.skip(update.version);
    if (choice === 'open') await openUrl(update.url);
  } catch (e) {
    toast(errorMessage(e), true);
  }
}

/** The daily look. The pop-up waits for the home screen, so it never covers What's new, the camera or a dialog. */
export function startUpdateCheck(): void {
  setTimeout(async () => {
    if (!settings().checkUpdates) return;
    const update = await updater.check(false).catch(() => null); // offline: the next start tries again
    if (!update) return;
    const show = () => {
      if (!settings().checkUpdates || shown === update.version) return;
      if (topScreen()?.name === 'home' && !document.querySelector('.backdrop')) void offer(update);
      else setTimeout(show, 1000);
    };
    show();
  }, FIRST_LOOK);
}

/** The "Check now" button. */
export async function checkNow(): Promise<void> {
  let update: Update | null;
  try {
    update = await updater.check(true);
  } catch {
    toast('Could not check for a new version', true);
    return;
  }
  if (update) await offer(update);
  else toast('Reefora Scan is up to date');
}
