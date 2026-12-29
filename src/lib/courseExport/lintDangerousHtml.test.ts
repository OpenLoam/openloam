import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Flags new `dangerouslySetInnerHTML` with unsanitized HTML. The `__html` value
 * must be exactly one call to renderSafeHtml/renderLessonHtml/cleanLessonHtml
 * (optionally followed by `|| 'textreserv'`), nothing more. Exceptions are given per file with
 * the expected count; if the count changes the test fails.
 */
const ALLOWLIST: Record<string, number> = {
  // The variable has already been sanitized with renderSafeHtml in the useMemo above.
  'src/components/blocks/blocks.tsx': 1,
  // Generated CSS (--color-*) from the code's own chart config, no database HTML.
  'src/components/ui/chart.tsx': 1,
};

const SELF = 'src/lib/courseExport/lintDangerousHtml.test.ts';
const USE = /dangerouslySetInnerHTML\s*[=:]/g;
const SANITIZED = /^\{\s*__html\s*:\s*(?:renderSafeHtml|renderLessonHtml|cleanLessonHtml)\(/;

/** Index of the parenthesis/brace that closes the one opened at `open`, or -1. */
function matching(s: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '{': '}' };
  const stack: string[] = [];
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === ')' || c === '}') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/** Number of uses of dangerouslySetInnerHTML in `src` whose value is not a plain sanitizer call. */
export function findUnsanitized(src: string): number {
  let bad = 0;
  for (const m of src.matchAll(USE)) {
    let i = m.index! + m[0].length;
    while (/\s/.test(src[i] ?? '')) i++;
    // JSX: `={{ __html: ... }}` (expression braces around the object); object: `: { __html: ... }`.
    let objStart = i;
    if (src[i] === '{' && src[i + 1] !== undefined) {
      const inner = src.slice(i + 1).trimStart();
      if (inner.startsWith('{')) objStart = i + 1 + (src.slice(i + 1).length - inner.length);
    }
    const end = matching(src, objStart);
    const obj = end === -1 ? '' : src.slice(objStart, end + 1);
    const head = SANITIZED.exec(obj);
    let ok = false;
    if (head) {
      const open = head[0].length - 1;
      const close = matching(obj, open);
      if (close !== -1) {
        const rest = obj.slice(close + 1);
        ok = /^\s*(?:\|\|\s*(?:'[^']*'|"[^"]*"|`[^`$]*`)\s*)?\}$/.test(rest);
      }
    }
    if (!ok) bad++;
  }
  return bad;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(name) && !/\.test\./.test(name) && !p.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

describe('findUnsanitized (the check function)', () => {
  const jsx = (v: string) => `<div dangerouslySetInnerHTML={{ __html: ${v} }} />`;
  it('approves clean calls, also multi-line ones and with a text fallback', () => {
    expect(findUnsanitized(jsx('renderSafeHtml(post.body)'))).toBe(0);
    expect(findUnsanitized(jsx("renderLessonHtml(a) || '<p>(tomt)</p>'"))).toBe(0);
    expect(findUnsanitized(`<div\n  className="x"\n  dangerouslySetInnerHTML={{\n    __html: cleanLessonHtml(f(a, (b)))\n  }}\n/>`)).toBe(0);
  });
  it('flags unsanitized, mixed and lone variables', () => {
    expect(findUnsanitized(jsx('renderSafeHtml(a) + userHtml'))).toBe(1);
    expect(findUnsanitized(jsx('userHtml + renderSafeHtml(a)'))).toBe(1);
    expect(findUnsanitized(jsx('renderSafeHtml(a) || userHtml'))).toBe(1);
    expect(findUnsanitized(jsx('post.body'))).toBe(1);
    expect(findUnsanitized(`<div\n dangerouslySetInnerHTML={{\n __html: html\n }} />`)).toBe(1);
  });
  it('counts several occurrences and ignores mentions in comments', () => {
    expect(findUnsanitized(jsx('a') + jsx('renderSafeHtml(b)') + jsx('c'))).toBe(2);
    expect(findUnsanitized('// använd inte `dangerouslySetInnerHTML` utan sanering')).toBe(0);
  });
});

describe('dangerouslySetInnerHTML in src/', () => {
  it('used only with clean sanitizing or an allowlist with an exact count', () => {
    const actual: Record<string, number> = {};
    for (const file of walk('src')) {
      if (file === SELF) continue;
      const n = findUnsanitized(readFileSync(file, 'utf8'));
      if (n > 0) actual[file] = n;
    }
    expect(actual).toEqual(ALLOWLIST);
  });
});
