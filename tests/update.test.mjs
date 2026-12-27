import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

// Not every Node 22 can load TypeScript itself. update.ts imports nothing, so one file is enough.
const source = readFileSync(new URL('../src/update.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: 'ES2022', module: 'ESNext' } });
const { createUpdater, newer, pick } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

const OWN = 'https://github.com/Hafij-DEU/Scan/releases/';
const release = (tag = 'v1.10.0', more = {}) => {
  const v = tag.slice(1);
  const names = [`DocScan-${v}-amd64.deb`, `DocScan-${v}-portable-x64.exe`, `DocScan-${v}-setup-x64.exe`, `DocScan-${v}.apk`, 'SHA256SUMS'];
  return {
    tag_name: tag,
    body: '## Changes\n- **New:** a `thing`\ntext\n* <b>two</b>',
    assets: names.map((n) => ({ browser_download_url: `${OWN}download/${tag}/${n}`, digest: `sha256:${'A'.repeat(64)}` })),
    ...more,
  };
};
const answer = (data) => JSON.stringify(data);

function make(ask, time = { now: 1e12 }) {
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  return createUpdater({ current: '1.9.0', system: 'linux', storage, ask, now: () => time.now });
}

test('versions are compared as numbers', () => {
  assert.ok(newer('1.10.0', '1.9.9'));
  assert.ok(newer('v2.0.0', '1.99.99'));
  assert.ok(!newer('1.10.0', '1.10.0'));
  assert.ok(!newer('1.9.0', '1.10.0'));
  assert.ok(!newer('', '1.0.0'));
  assert.ok(newer('1.2.0', '1.2.0-beta.1'));
  assert.ok(!newer('1.2.0-beta.1', '1.2.0'));
});

test('each system gets its own package', () => {
  const url = (system) => pick(release(), system).url;
  assert.equal(url('android'), `${OWN}download/v1.10.0/DocScan-1.10.0.apk`);
  assert.equal(url('linux'), `${OWN}download/v1.10.0/DocScan-1.10.0-amd64.deb`);
  assert.equal(url('windows'), `${OWN}download/v1.10.0/DocScan-1.10.0-setup-x64.exe`);
  assert.equal(url('browser'), `${OWN}tag/v1.10.0`);
});

test('a package without a checksum is not taken', () => {
  assert.equal(pick(release(), 'linux').sha256, 'a'.repeat(64));
  for (const digest of [undefined, null, '', 'sha256:12', `sha512:${'a'.repeat(64)}`]) {
    const url = `${OWN}download/v1.10.0/DocScan-1.10.0-amd64.deb`;
    const u = pick(release('v1.10.0', { assets: [{ browser_download_url: url, digest }] }), 'linux');
    assert.deepEqual([u.url, u.sha256], [`${OWN}tag/v1.10.0`, '']);
  }
});

test('a package from anywhere else is not taken: the release page opens instead', () => {
  for (const url of [
    'https://example.com/DocScan-1.10.0-amd64.deb',
    'https://github.com/Other/Scan/releases/download/v1.10.0/DocScan-1.10.0-amd64.deb',
    `${OWN}download/v1.10.0/../DocScan-1.10.0-amd64.deb`,
  ]) {
    const u = pick(release('v1.10.0', { assets: [{ browser_download_url: url, digest: `sha256:${'a'.repeat(64)}` }] }), 'linux');
    assert.deepEqual([u.url, u.sha256], [`${OWN}tag/v1.10.0`, '']);
  }
});

test('drafts, prereleases and strange tags are refused; notes are the bullet lines', () => {
  for (const bad of [release('v2.0.0', { draft: true }), release('v2.0.0', { prerelease: true }), { tag_name: 'v1/../..' }, {}, null]) {
    assert.throws(() => pick(bad, 'linux'));
  }
  assert.deepEqual(pick(release(), 'linux').notes, ['New: a thing', '<b>two</b>']);
});

test('GitHub answers when the server does not, or sends nonsense', async () => {
  for (const first of [() => { throw new Error('offline'); }, () => '<html>', () => answer({ error: 'x' })]) {
    const asked = [];
    const u = make(async (source) => {
      asked.push(source);
      return source === 0 ? first() : answer(release());
    });
    assert.equal((await u.check(false)).version, '1.10.0');
    assert.deepEqual(asked, [0, 1]);
  }
});

test('looks once a day and respects skip', async () => {
  const time = { now: 1e12 };
  let asked = 0;
  let tag = 'v1.10.0';
  const u = make(async () => { asked++; return answer(release(tag)); }, time);
  assert.ok(await u.check(false));
  assert.equal(await u.check(false), null);
  assert.equal(asked, 1);
  time.now += 25 * 3600e3;
  assert.ok(await u.check(false), 'Later: offered again the next day');
  u.skip('1.10.0');
  time.now += 25 * 3600e3;
  assert.equal(await u.check(false), null);
  assert.ok(await u.check(true), 'the button shows a skipped version');
  tag = 'v1.11.0';
  time.now += 25 * 3600e3;
  assert.equal((await u.check(false)).version, '1.11.0');
});

test('an offline start does not use up the day', async () => {
  let online = false;
  const u = make(async () => { if (!online) throw new Error('offline'); return answer(release()); });
  await assert.rejects(u.check(false));
  online = true;
  assert.ok(await u.check(false));
});
