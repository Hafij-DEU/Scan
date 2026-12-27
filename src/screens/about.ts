import { h, iconButton } from '../ui/dom';
import { pop, type Screen } from '../ui/router';

const REPO = 'https://github.com/Hafij-DEU/Scan';

export function aboutScreen(): Screen {
  const el = h('div', { class: 'about' },
    h('header', { class: 'bar' },
      iconButton('back', 'Back', () => pop()),
      h('h1', { class: 'bar-title' }, 'About'),
    ),
    h('main', { class: 'content' },
      h('h2', {}, `Reefora Scan ${__APP_VERSION__}`),
      h('p', { class: 'muted' }, 'Formerly DocScan.'),
      h('p', {}, 'Developed by Md. Hafijur Rahman'),
      h('p', {}, 'GitHub: ', h('a', { href: REPO, target: '_blank', rel: 'noreferrer' }, REPO)),
      h('p', {}, 'License: MIT'),
      h('p', { class: 'muted' }, 'Third-party software: Tauri (MIT or Apache-2.0) with the system web view (WebKitGTK on Linux, Microsoft Edge WebView2 on Windows) on desktop, AndroidX WebKit (Apache-2.0) on Android. Text recognition uses tesseract.js and tesseract.js-core with the English Tesseract data (Apache-2.0), loaded only when you use it. The PDF writer and image processing are written from scratch. Details: THIRD_PARTY_NOTICES.md in the GitHub repository.'),
      h('p', { class: 'muted' }, 'Privacy: scans stay on the device. The app goes online for Google Drive sync, which you turn on in Settings, and once a day to count this device and to look for a new version. Settings turns both off.'),
      h('p', { class: 'muted' }, 'This app was generated with AI. Developer support may not be available.'),
    ),
  );
  return { name: 'about', el };
}
