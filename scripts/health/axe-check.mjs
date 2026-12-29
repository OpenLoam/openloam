// Accessibility check (WCAG 2.1 A/AA) of the public pages with axe-core in Chromium.
// Compared with a baseline (axe-baseline.tsv, key = page + rule): only NEW pairs warn,
// pairs that disappear do not. Starts as a warning: the script exits 0 even with new
// errors and writes axe_new=<count> to $GITHUB_OUTPUT instead (the workflow alerts on that).
//
// Locked mode: SiteLockGate redirects all public pages to a temporary start page. To
// still be able to audit the real pages the script rewrites the response to the site_lock query to
// "unlocked", only in this browser (the curtain is frontend, see src/lib/siteLock.ts). If the site is
// locked, the temporary start page is also audited, under the key "/ (locked)".
//
// Requires playwright and @axe-core/playwright (installed with --no-save in the workflow).
// Environment: SITE_URL (required), SUPABASE_URL + SUPABASE_ANON_KEY (optional: detail pages for the
// first published course/service/blog post), HEALTH_REPORT, HEALTH_OUT, GITHUB_OUTPUT.
// Flag: --update-baseline rewrites axe-baseline.tsv with today's errors.

import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { instructorPageTargets } from './lib.mjs';

const SITE = (process.env.SITE_URL ?? '').replace(/\/$/, '');
if (!SITE) {
  console.error('SITE_URL is missing');
  process.exit(2);
}
const BASELINE = join(dirname(fileURLToPath(import.meta.url)), 'axe-baseline.tsv');
const UPDATE = process.argv.includes('--update-baseline');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const LOCKED_KEY = '/ (locked)';

// Static public pages (not the English aliases; same components)
const PAGES = [
  '/', '/kurser', '/tjanster', '/blogg', '/om', '/gemenskap', '/kontakt', '/integritet', '/villkor', '/tillganglighet',
  '/login', '/signup', '/glomt-losenord',
];
// Detail pages: the first published row (sorted by slug), key with :slug so the baseline is stable
const DETAIL = [
  { table: 'courses', key: '/kurser/:slug', path: (s) => `/kurser/${s}` },
  { table: 'services', key: '/tjanster/:slug', path: (s) => `/tjanster/${s}` },
  { table: 'blog_posts', key: '/blogg/:slug', path: (s) => `/blogg/${s}` },
];

// Per element: selector + axe's data (e.g. colours and contrast for color-contrast)
const details = (v) =>
  v.nodes.map((n) => ({ target: n.target?.join(' '), html: clip(n.html, 200), data: n.any?.[0]?.data ?? null }));
const clip = (s, n = 120) => String(s).replace(/[`|\t\r\n]+/g, ' ').slice(0, n);

async function detailTargets() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  const out = [];
  for (const d of DETAIL) {
    try {
      const res = await fetch(`${url}/rest/v1/${d.table}?is_published=eq.true&select=slug&order=slug&limit=1`, {
        headers: { apikey: key },
      });
      const [row] = res.ok ? await res.json() : [];
      if (row?.slug) out.push({ key: d.key, path: d.path(encodeURIComponent(row.slug)) });
    } catch {
      /* skip the detail page */
    }
  }
  out.push(...await instructorPageTargets(url, key));
  return out;
}

// Waits until React has rendered something and the network has calmed down (like render-check, but a bit more patience
// so data has arrived before axe runs)
async function settle(page) {
  await page
    .waitForFunction(() => (document.getElementById('root')?.innerText.trim().length ?? 0) >= 20 && !document.querySelector('[data-page-loading]'), null, { timeout: 15_000 })
    .catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
  await page.waitForTimeout(500);
}

async function scan(browser, path, { unlock }) {
  const context = await browser.newContext({ locale: 'sv-SE', viewport: { width: 1280, height: 900 } });
  let locked = false;
  if (unlock) {
    await context.route(/\/rest\/v1\/admin_settings\?.*key=eq\.site_lock/, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      try {
        const json = JSON.parse(body);
        const rows = Array.isArray(json) ? json : [json];
        for (const r of rows) {
          if (!r?.value) continue;
          const v = JSON.parse(r.value);
          if (v.enabled) locked = true;
          r.value = JSON.stringify({ ...v, enabled: false });
        }
        body = JSON.stringify(json);
      } catch {
        /* leave the response untouched */
      }
      await route.fulfill({ response: res, body });
    });
  }
  const page = await context.newPage();
  try {
    await page.goto(SITE + path, { waitUntil: 'load', timeout: 30_000 });
    await settle(page);
    const finalPath = new URL(page.url()).pathname;
    const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    return { finalPath, locked, violations: result.violations };
  } finally {
    await context.close();
  }
}

async function siteLockEnabled() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url}/rest/v1/admin_settings?key=eq.site_lock&select=value`, { headers: { apikey: key } });
    const [row] = res.ok ? await res.json() : [];
    return row?.value ? JSON.parse(row.value).enabled === true : false;
  } catch {
    return null;
  }
}

function readBaseline() {
  if (!existsSync(BASELINE)) return null;
  const set = new Map();
  for (const line of readFileSync(BASELINE, 'utf8').split('\n')) {
    if (!line.trim() || line.startsWith('#') || line.startsWith('page\t')) continue;
    const [page, rule, , nodes] = line.split('\t');
    set.set(`${page}\t${rule}`, Number(nodes) || 0);
  }
  return set;
}

// ── Run ───────────────────────────────────────────────────────────────────────
const targets = [...PAGES.map((p) => ({ key: p, path: p })), ...(await detailTargets())];
const browser = await chromium.launch();
const found = []; // { page, rule, impact, nodes, help, target }
const notes = [];
let errors = 0;
let sawLock = false;

for (const t of targets) {
  try {
    const r = await scan(browser, t.path, { unlock: true });
    sawLock ||= r.locked;
    if (r.finalPath !== t.path.split('?')[0]) notes.push(`${t.key} → ${r.finalPath}`);
    for (const v of r.violations) {
      found.push({
        page: t.key,
        rule: v.id,
        impact: v.impact ?? '',
        nodes: v.nodes.length,
        help: v.help,
        target: clip(v.nodes[0]?.target?.join(' ') ?? '', 80),
        details: details(v),
      });
    }
  } catch (e) {
    errors++;
    notes.push(`${t.key}: could not be checked (${clip(e.message)})`);
  }
}

// Locked mode: also audit the temporary start page that visitors actually see
const lockedNow = sawLock || (await siteLockEnabled()) === true;
if (lockedNow) {
  try {
    const r = await scan(browser, '/', { unlock: false });
    for (const v of r.violations) {
      found.push({ page: LOCKED_KEY, rule: v.id, impact: v.impact ?? '', nodes: v.nodes.length, help: v.help, target: clip(v.nodes[0]?.target?.join(' ') ?? '', 80), details: details(v) });
    }
  } catch (e) {
    errors++;
    notes.push(`${LOCKED_KEY}: could not be checked (${clip(e.message)})`);
  }
}
await browser.close();

found.sort((a, b) => a.page.localeCompare(b.page) || a.rule.localeCompare(b.rule));
const header =
  '# axe baseline (WCAG 2.1 A/AA) for the health check. Only new page+rule pairs warn.\n' +
  '# Update: see scripts/health/README.md. The columns impact/nodes/help are information only.\n' +
  'page\trule\timpact\tnodes\thelp\n';
const tsv = header + found.map((f) => [f.page, f.rule, f.impact, f.nodes, clip(f.help, 100)].join('\t')).join('\n') + '\n';
if (process.env.HEALTH_OUT) {
  writeFileSync(join(process.env.HEALTH_OUT, 'axe-current.tsv'), tsv);
  writeFileSync(join(process.env.HEALTH_OUT, 'axe-details.json'), JSON.stringify(found, null, 1));
}

if (UPDATE) {
  if (errors) {
    console.error(`The baseline was not updated: ${errors} pages could not be checked.\n${notes.join('\n')}`);
    process.exit(2);
  }
  writeFileSync(BASELINE, tsv);
  console.log(`Wrote ${found.length} rows to ${BASELINE}`);
  process.exit(0);
}

const baseline = readBaseline();
const fresh = baseline ? found.filter((f) => !baseline.has(`${f.page}\t${f.rule}`)) : found;
const currentKeys = new Set(found.map((f) => `${f.page}\t${f.rule}`));
const gone = baseline ? [...baseline.keys()].filter((k) => !currentKeys.has(k)) : [];

let md = '\n### Accessibility (axe, WCAG 2.1 AA)\n\n';
md += `${targets.length + (lockedNow ? 1 : 0)} pages checked${lockedNow ? ' (the site is locked: the pages were checked with the curtain disabled, plus the temporary start page)' : ''}. `;
md += `${found.length} page+rule pairs in total, ${baseline ? `${found.length - fresh.length} in the baseline` : '**no baseline**'}.\n\n`;
if (fresh.length) {
  md += `⚠️ **${fresh.length} new** (not in \`scripts/health/axe-baseline.tsv\`):\n\n| Page | Rule | Impact | Hits | First element |\n|---|---|---|---|---|\n`;
  for (const f of fresh) md += `| ${f.page} | [${f.rule}](https://dequeuniversity.com/rules/axe/4.14/${f.rule}) | ${f.impact} | ${f.nodes} | \`${f.target}\` |\n`;
  md += '\nFix them, or approve them by updating the baseline (see `scripts/health/README.md`).\n';
} else {
  md += '✅ No new errors compared with the baseline.\n';
}
if (gone.length) md += `\n🎉 ${gone.length} pairs in the baseline are no longer seen (${gone.slice(0, 10).map((k) => k.replace('\t', ' · ')).join(', ')}${gone.length > 10 ? ', …' : ''}). Consider removing them from the baseline.\n`;
if (notes.length) md += `\n${notes.map((n) => `- ${n}`).join('\n')}\n`;

if (process.env.HEALTH_REPORT) appendFileSync(process.env.HEALTH_REPORT, md);
console.log(md);
for (const f of fresh) console.log(`::warning title=axe: ${f.rule}::${f.page}: ${f.help} (${f.nodes} elements)`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `axe_new=${fresh.length + errors}\n`);
process.exit(0);
