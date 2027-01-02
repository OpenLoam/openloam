import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latestVersion, REPO, rewriteHref, toPage } from './pages-lib.mjs';

const pages = { 'docs/self-hosting.md': '/self-hosting/', 'docs/help/en/discord.md': '/help/discord/' };

test('a link leads to the page here, otherwise to the file on GitHub in the same version', () => {
  const to = (href, source = 'docs/releasing.md') => rewriteHref(href, source, pages, 'v1.2.3');
  assert.equal(to('self-hosting.md#7-email'), '/self-hosting/#7-email');
  assert.equal(to('../docs/help/en/discord.md'), '/help/discord/');
  assert.equal(to('../SECURITY.md#x'), `${REPO}/blob/v1.2.3/SECURITY.md#x`);
  assert.equal(to('docs/self-hosting.md', 'CHANGELOG.md'), '/self-hosting/');
  for (const same of ['#here', 'https://example.com/a.md', 'mailto:a@example.com']) assert.equal(to(same), same);
  assert.throws(() => to('../../secret.md'), /leaves the repository/);
});

test('the heading becomes the title, and code is left alone', () => {
  const page = toPage('# Say "hi" to `npm`\n\nSee [`a`](self-hosting.md) and `[b](self-hosting.md)`.\n\n```md\n# [c](self-hosting.md)\n```\n[d]: self-hosting.md\n', { source: 'docs/x.md', pages });
  assert.equal(page, '---\ntitle: "Say \\"hi\\" to npm"\n---\n\nSee [`a`](/self-hosting/) and `[b](self-hosting.md)`.\n\n```md\n# [c](self-hosting.md)\n```\n[d]: /self-hosting/\n');
  assert.throws(() => toPage('no heading', { source: 'docs/x.md' }), /docs\/x\.md/);
});

test('the latest version is the first one with a number', () => {
  assert.equal(latestVersion('## [Unreleased]\n\n## [0.2.0] - 2027-01-01\n\n## [0.1.0] - 2026-12-01'), '0.2.0');
  assert.equal(latestVersion('## [Unreleased]'), null);
});
