import {
  canCancelUpdate, canInstallUpdate, cancelUpdate, installUpdate, isAndroid, isDesktop, latestRelease, openUrl, restartApp, watchUpdate,
  type UpdateState,
} from '../platform';
import { settings } from '../settings';
import { errorMessage, h, modal, toast } from '../ui/dom';
import { topScreen } from '../ui/router';
import { createUpdater, type System, type Update } from '../update';

const FIRST_LOOK = 5_000;
const PAGE = 'https://github.com/Hafij-DEU/Scan/releases/';

const system: System = isAndroid ? 'android' : !isDesktop ? 'browser' : /Windows/.test(navigator.userAgent) ? 'windows' : 'linux';
const updater = createUpdater({
  current: __APP_VERSION__,
  system,
  // Asked for only when needed: blocked storage must not keep the app from opening.
  storage: { getItem: (key) => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  ask: latestRelease,
});
/** The version the pop-up showed since the app started. */
let shown = '';

async function offer(update: Update): Promise<void> {
  shown = update.version;
  const install = !!update.sha256 && await canInstallUpdate().catch(() => false);
  const choice = await modal<'skip' | 'later' | 'open'>((done) => h('div', { class: 'dialog', role: 'dialog', 'aria-labelledby': 'update-title' },
    h('h2', { id: 'update-title' }, `Reefora Scan ${update.version} is available`),
    h('p', {}, `You have ${__APP_VERSION__}.`),
    update.notes.length > 0 && h('ul', { class: 'update-notes' }, ...update.notes.map((note) => h('li', {}, note))),
    h('div', { class: 'dialog-actions wrap' },
      h('button', { class: 'text-btn', onclick: () => done('skip') }, 'Skip this version'),
      h('button', { class: 'text-btn', onclick: () => done('later') }, 'Later'),
      h('button', { class: 'text-btn primary', onclick: () => done('open') }, install ? 'Update' : 'Open download page'),
    ),
  ), 'later');
  try {
    if (choice === 'skip') updater.skip(update.version);
    if (choice === 'open' && install) void run(update.url, update.sha256);
    else if (choice === 'open') await openUrl(update.sha256 ? `${PAGE}tag/v${update.version}` : update.url);
  } catch (e) {
    toast(errorMessage(e), true);
  }
}

/** The state an open progress dialog shows; null while there is none. */
let showState: ((s: UpdateState) => void) | null = null;

/** Shows a running update: the download, the wait for the password or Android's install screen, and how it ended. */
async function progress(): Promise<void> {
  const title = h('h2', { id: 'update-title' }, 'Updating Reefora Scan');
  const text = h('p', { role: 'status' });
  const bar = h('progress', { class: 'update-bar', max: '100' });
  const actions = h('div', { class: 'dialog-actions wrap' });
  let last: UpdateState['state'] = 'idle';
  const choice = await modal<'close' | 'page' | 'restart'>((done) => {
    const button = (label: string, value: 'close' | 'page' | 'restart', primary = false) =>
      h('button', { class: `text-btn ${primary ? 'primary' : ''}`, onclick: () => done(value) }, label);
    showState = (s) => {
      const changed = s.state !== last;
      last = s.state;
      if (s.state === 'idle') return done('close');
      text.textContent = s.state === 'downloading' ? (s.percent >= 0 ? `Downloading… ${s.percent}%` : 'Downloading…')
        : s.state === 'installing' ? 'Installing…'
        : s.state === 'permission' ? 'Allow Reefora Scan to install apps, then come back here.'
        : s.state === 'confirm' ? "Confirm the update on Android's install screen."
        : s.state === 'failed' ? s.error
        : 'The update is installed. Restart the app to use it.';
      if (s.state === 'downloading' && s.percent >= 0) bar.value = s.percent;
      else bar.removeAttribute('value');
      if (!changed) return;
      const over = s.state === 'failed' || s.state === 'done';
      bar.hidden = over;
      if (s.state === 'failed') title.textContent = 'The update was not installed';
      actions.replaceChildren(...(s.state === 'failed' ? [button('Close', 'close'), button('Open download page', 'page', true)]
        : s.state === 'done' ? [button('Later', 'close'), button('Restart now', 'restart', true)]
        : canCancelUpdate ? [button('Cancel', 'close')] : []));
    };
    return h('div', { class: 'dialog', role: 'dialog', 'aria-labelledby': 'update-title' }, title, text, bar, actions);
  }, 'close');
  showState = null;
  if (choice === 'page') await openUrl(`${PAGE}latest`).catch((e) => toast(errorMessage(e), true));
  else if (choice === 'restart') await restartApp();
  // Android: stop the download, or forget the message about a failed one.
  if (choice !== 'restart' && last !== 'idle' && canCancelUpdate) cancelUpdate();
}

function onState(s: UpdateState): void {
  if (!showState) {
    if (s.state === 'idle') return;
    // The dialog was closed on the desktop: say only how it ended.
    if (isDesktop) {
      if (s.state === 'done') toast('The update is installed. Restart the app to use it.');
      if (s.state === 'failed') toast(s.error, true);
      return;
    }
    void progress();
  }
  showState?.(s);
}

function run(url: string, sha256: string): void {
  void progress();
  installUpdate(url, sha256, onState);
}

/** The daily look. The pop-up waits for the home screen, so it never covers What's new, the camera or a dialog. */
export function startUpdateCheck(): void {
  // Android may close the app when it is allowed to install apps: the update goes on when it opens again.
  try {
    watchUpdate(onState);
  } catch {
    // an update that cannot be watched must not keep the app from opening
  }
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
