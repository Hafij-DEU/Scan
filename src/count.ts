/**
 * Counts this device once a day, so the developer knows how many devices use the app. It sends the app's
 * name, its version, the system and a code. The code is a hash of the app, the month and the device's own
 * number: the same all month, also after a reinstall, and another one next month. The number never leaves
 * the device. No name, scan or account is sent. Settings › "Count this device" turns it off.
 */
import { isAndroid, machineNumber } from './platform';
import { settings } from './settings';

const SERVER = 'https://app-counter.hafijbd.workers.dev';
const APP = 'reefora-scan';
const SINCE_KEY = 'docscan.countSince';
const DAY_KEY = 'docscan.countDay';
/** A new device waits, so that it can be turned off before anything is sent. */
const FIRST_WAIT = 24 * 3600_000;

export async function codeOf(day: string, id: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${APP}|${day.slice(0, 7)}|${id}`));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Sends when this device was not counted today. Answers "sent", or why it did not send. */
export async function countDevice(now = Date.now()): Promise<string> {
  if (!settings().countDevice) return 'off';
  const since = Number(localStorage.getItem(SINCE_KEY));
  if (!since) {
    localStorage.setItem(SINCE_KEY, String(now));
    return 'new';
  }
  if (now >= since && now - since < FIRST_WAIT) return 'new';
  const day = new Date(now).toISOString().slice(0, 10);
  if (localStorage.getItem(DAY_KEY) === day) return 'today';
  const id = await machineNumber();
  if (!id) return 'no machine number';
  const os = isAndroid ? 'android' : /Windows/.test(navigator.userAgent) ? 'windows' : 'linux';
  // text/plain: a plain request that needs no permission round first
  const reply = await fetch(`${SERVER}/v1/count`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ app: APP, version: __APP_VERSION__, os, code: await codeOf(day, id) }),
  });
  if (reply.status !== 204) return `the counter answered ${reply.status}`;
  localStorage.setItem(DAY_KEY, day);
  return 'sent';
}

/** Looks a few seconds from now and then every hour. Offline: the next look tries again. */
export function startCounting(): void {
  const look = () => void countDevice().catch(() => {});
  setTimeout(look, 10_000);
  setInterval(look, 3600_000);
}
