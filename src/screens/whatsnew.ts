import { h, icon, iconButton } from '../ui/dom';
import { pop, type Screen } from '../ui/router';
import { releases, showNewTags, type Release } from '../whatsnew';

/** One card per release: the latest is open, the older ones can be opened. */
export function whatsNewScreen(): Screen {
  const tags = showNewTags();
  const el = h('div', { class: 'whatsnew' },
    h('header', { class: 'bar' },
      iconButton('back', 'Back', () => pop()),
      h('h1', { class: 'bar-title' }, "What's new"),
    ),
    h('main', { class: 'content settings' }, ...releases().map((r, i) => card(r, i === 0, tags && i === 0))),
  );
  return { name: 'whatsnew', el };
}

function card(release: Release, latest: boolean, tags: boolean): HTMLElement {
  const date = new Date(`${release.date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return h('details', { class: 'release', open: latest },
    h('summary', {},
      h('span', { class: 'release-version' }, `Version ${release.version}`),
      release.version === __APP_VERSION__ && h('span', { class: 'release-installed' }, 'Installed'),
      h('span', { class: 'release-date' }, date),
      icon('right'),
    ),
    h('ul', {}, ...release.changes.map(([kind, text]) => h('li', {},
      h('span', { class: `change change-${kind.toLowerCase()}` }, kind),
      h('span', { class: 'change-text' }, text),
      tags && h('span', { class: 'new-tag' }, 'NEW'),
    ))),
  );
}
