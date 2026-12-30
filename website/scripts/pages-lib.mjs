// Turns the repository's own Markdown into pages for the site. Pure, tested in pages-lib.test.mjs.
import { posix } from 'node:path';

export const REPO = 'https://github.com/OpenLoam/openloam';
const isExternal = (href) => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');

/** The address of a link in `source` (a path in the repository): a page here, otherwise the file on GitHub. */
export function rewriteHref(href, source, pages, ref) {
  if (isExternal(href) || href.startsWith('#')) return href;
  const [path, hash] = href.split('#');
  const target = posix.normalize(posix.join(posix.dirname(source), path));
  if (target.startsWith('..')) throw new Error(`${source}: the link ${href} leaves the repository`);
  const anchor = hash ? `#${hash}` : '';
  return (pages[target] ?? `${REPO}/blob/${ref}/${target}`) + anchor;
}

/** Runs `change` on the text outside code, which is shown as it is written. */
function outsideCode(markdown, change) {
  let fence = null;
  return markdown.split('\n').map((line) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      return line;
    }
    if (mark) { fence = mark; return line; }
    return line.split(/(`+[^`]*`+)/).map((part, i) => (i % 2 ? part : change(part))).join('');
  }).join('\n');
}

/** One document as a page: the first heading becomes the title, and links lead to the right place. */
export function toPage(markdown, { source, pages = {}, ref = 'main', description, extra = '' }) {
  const heading = /^# +(.+?)\s*$/m.exec(markdown);
  if (!heading) throw new Error(`${source}: no heading to use as the title`);
  const body = markdown.slice(0, heading.index) + markdown.slice(heading.index + heading[0].length);
  // A link's text may hold code, so the address is rewritten on its own: `](address)` and `[name]: address`.
  const text = outsideCode(body, (part) => part
    .replace(/\]\(([^)\s]+)\)/g, (_, href) => `](${rewriteHref(href, source, pages, ref)})`)
    .replace(/^(\[[^\]]+\]: +)(\S+)/, (_, name, href) => name + rewriteHref(href, source, pages, ref)));
  const front = [`title: ${JSON.stringify(heading[1].replace(/`/g, ''))}`];
  if (description) front.push(`description: ${JSON.stringify(description)}`);
  if (extra) front.push(extra);
  return `---\n${front.join('\n')}\n---\n\n${text.trim()}\n`;
}

/** The latest version in the changelog, or null before the first one. */
export function latestVersion(changelog) {
  return /^## \[(\d+\.\d+\.\d+[^\]]*)\]/m.exec(changelog)?.[1] ?? null;
}
