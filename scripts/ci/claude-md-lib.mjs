// Pure logic for scripts/ci/claude-md-sync.mjs: which sections of CLAUDE.md and of the public
// version docs/CLAUDE.public.md changed, and which of them changed in only one of the two files.
//
// A section is matched by its heading without a trailing parenthesis ("Tax profile (layer 1)" =
// "Tax profile"), so the same section normally needs no entry below. A new section in CLAUDE.md
// requires a decision: write it in the public file too, or list it here as private
// (src/test/claudeMdSync.test.ts fails until one of them is done).

/** Sections that deliberately exist only in CLAUDE.md: the operations of one particular site. */
export const PRIVATE_ONLY = ['Backup', 'Running costs'];

/** Sections with another heading in the public file: heading in CLAUDE.md ⇒ heading in the public file. */
export const RENAMED = {};

/** The heading without #, trailing parentheses and surrounding space. */
export function sectionName(heading) {
  let name = heading.replace(/^#+\s*/, '').trim();
  while (/\s\([^()]*\)$/.test(name)) name = name.replace(/\s\([^()]*\)$/, '').trim();
  return name;
}

/**
 * The sections of a Markdown text: name ⇒ { line, text }. A section ends at the next heading of any
 * level, so a change in a subsection does not count as a change in its parent.
 */
export function parseSections(markdown) {
  const sections = new Map();
  let current = null;
  let fence = null;
  markdown.split(/\r?\n/).forEach((line, i) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    } else if (mark) {
      fence = mark;
    } else if (/^#{1,6}\s/.test(line)) {
      const name = sectionName(line);
      current = sections.get(name) ?? { line: i + 1, text: '' };
      sections.set(name, current);
      return;
    }
    if (current) current.text += `${line.trimEnd()}\n`;
  });
  for (const section of sections.values()) section.text = section.text.trim();
  return sections;
}

/** Names of the sections that were added, removed or have another text. */
export function changedSections(before, after) {
  const a = parseSections(before);
  const b = parseSections(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((name) => a.get(name)?.text !== b.get(name)?.text);
}

/**
 * Sections changed in only one of the files. Adding a section that the other file already has, or
 * removing one that it does not have, brings the files closer together and is not reported.
 * @param files `{ private: { before, after }, public: { before, after } }`, the texts of the two files
 * @returns `[{ changedIn: 'private' | 'public', name, otherName, line }]`; `line` is where the section
 *   starts in the file that changed (1 if it was removed), `otherName` its heading in the other file
 */
export function findOneSided(files, { privateOnly = PRIVATE_ONLY, renamed = RENAMED } = {}) {
  const toPublic = (name) => (Object.hasOwn(renamed, name) ? renamed[name] : name);
  const toPrivate = new Map(Object.entries(renamed).map(([from, to]) => [to, from]));
  const changedPrivate = changedSections(files.private.before, files.private.after).filter((n) => !privateOnly.includes(n));
  const changedPublic = changedSections(files.public.before, files.public.after);
  const inPrivate = new Set(changedPrivate.map(toPublic));
  const inPublic = new Set(changedPublic);
  const before = { private: parseSections(files.private.before), public: parseSections(files.public.before) };
  const after = { private: parseSections(files.private.after), public: parseSections(files.public.after) };
  const row = (changedIn, name, otherName) => ({ changedIn, name, otherName, line: after[changedIn].get(name)?.line ?? 1 });
  const drifts = ({ changedIn, name, otherName }) => {
    const other = after[changedIn === 'private' ? 'public' : 'private'].has(otherName);
    if (!before[changedIn].has(name)) return !other; // added
    if (!after[changedIn].has(name)) return other; // removed
    return true;
  };
  return [
    ...changedPrivate.filter((n) => !inPublic.has(toPublic(n))).map((n) => row('private', n, toPublic(n))),
    ...changedPublic.filter((n) => !inPrivate.has(n)).map((n) => row('public', n, toPrivate.get(n) ?? n)),
  ].filter(drifts);
}

/** Headings nobody has decided about, and entries in the lists above that no longer match anything. */
export function findUndecided(privateText, publicText, { privateOnly = PRIVATE_ONLY, renamed = RENAMED } = {}) {
  const inPrivate = new Set(parseSections(privateText).keys());
  const inPublic = new Set(parseSections(publicText).keys());
  const toPublic = (name) => (Object.hasOwn(renamed, name) ? renamed[name] : name);
  const expected = new Set([...inPrivate].filter((n) => !privateOnly.includes(n)).map(toPublic));
  return {
    missingInPublic: [...expected].filter((n) => !inPublic.has(n)),
    missingInPrivate: [...inPublic].filter((n) => !expected.has(n)),
    staleEntries: [...privateOnly, ...Object.keys(renamed)].filter((n) => !inPrivate.has(n)),
  };
}

const escapeData = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (s) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** A GitHub Actions annotation. The text comes from the files, so it is escaped. */
export function warningCommand({ file, line, title, message }) {
  return `::warning file=${escapeProperty(file)},line=${line},title=${escapeProperty(title)}::${escapeData(message)}`;
}
