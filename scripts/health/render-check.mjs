// Opens the site in a real browser and checks that the React app renders.
// Vercel answers 200 for index.html even when the JS bundle crashes, so HTTP checks are not enough.
// Requires the playwright package (installed with --no-save in the workflow). Environment: SITE_URL, HEALTH_REPORT.

import { chromium } from 'playwright';
import { appendFileSync } from 'node:fs';

const SITE = (process.env.SITE_URL ?? '').replace(/\/$/, '');
if (!SITE) {
  console.error('SITE_URL is missing');
  process.exit(2);
}

// When the site is locked everything redirects to the temporary start page, which must also render
const PAGES = ['/', '/kurser', '/tjanster', '/blogg', '/login'];
const clip = (s, n = 140) => String(s).replace(/[`|\r\n]+/g, ' ').slice(0, n);

const browser = await chromium.launch();
const rows = [];
let failed = 0;

for (const path of PAGES) {
  const page = await browser.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  try {
    // Not networkidle: Turnstile on the login page keeps the network active
    await page.goto(SITE + path, { waitUntil: 'load', timeout: 30_000 });
    await page
      .waitForFunction(() => (document.getElementById('root')?.innerText.trim().length ?? 0) >= 20 && !document.querySelector('[data-page-loading]'), null, { timeout: 15_000 })
      .catch(() => {});
    const text = await page.locator('#root').innerText({ timeout: 5_000 });
    // The header alone is enough text, so a page whose own file is missing must be caught here
    const loading = await page.locator('[data-page-loading]').count();
    if (pageErrors.length) {
      failed++;
      rows.push(['❌', path, `JS error: ${clip(pageErrors[0])}`]);
    } else if (text.trim().length < 20) {
      failed++;
      rows.push(['❌', path, 'the page is empty (#root rendered nothing)']);
    } else if (loading) {
      failed++;
      rows.push(['❌', path, 'the page content never loaded (only the header is shown)']);
    } else if (consoleErrors.length) {
      rows.push(['⚠️', path, `${consoleErrors.length} console errors, e.g. ${clip(consoleErrors[0], 100)}`]);
    } else {
      rows.push(['✅', path, new URL(page.url()).pathname !== path ? `→ ${new URL(page.url()).pathname}` : '']);
    }
  } catch (e) {
    failed++;
    rows.push(['❌', path, clip(e.message)]);
  }
  await page.close();
}
await browser.close();

let md = '\n### Rendering in the browser\n\n| | Page | Detail |\n|---|---|---|\n';
for (const [icon, path, detail] of rows) md += `| ${icon} | ${path} | ${detail} |\n`;
if (process.env.HEALTH_REPORT) appendFileSync(process.env.HEALTH_REPORT, md);
console.log(md);
process.exit(failed ? 1 : 0);
