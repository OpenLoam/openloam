import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// A button that only shows an icon must have a name: `aria-label`, or a hidden text. `title` alone is not
// enough: it isn't shown on touch screens, and some screen readers skip it.
const SRC = resolve(__dirname, '..');
const BUTTONS = new Set(['button', 'Button', 'IconButton']);
/** Attributes that give a name, or props that may carry one. */
const NAMED = new Set(['aria-label', 'aria-labelledby']);

/** Could these children show or read out text? Unknown expressions count as text: the test must not guess. */
function hasText(node: ts.Node): boolean {
  if (ts.isJsxText(node)) return node.text.trim() !== '';
  if (ts.isJsxExpression(node)) return !!node.expression && hasText(node.expression);
  if (ts.isParenthesizedExpression(node)) return hasText(node.expression);
  if (ts.isConditionalExpression(node)) return hasText(node.whenTrue) || hasText(node.whenFalse);
  if (ts.isBinaryExpression(node)) return hasText(node.right);
  if (ts.isJsxFragment(node)) return node.children.some(hasText);
  if (ts.isJsxElement(node)) return named(node.openingElement) || node.children.some(hasText);
  if (ts.isJsxSelfClosingElement(node)) return named(node) || attribute(node, 'alt') !== undefined;
  return node.kind !== ts.SyntaxKind.NullKeyword && node.kind !== ts.SyntaxKind.FalseKeyword && !(ts.isIdentifier(node) && /^icon$/i.test(node.text));
}
const attribute = (el: ts.JsxOpeningLikeElement, name: string) => el.attributes.properties
  .find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
const named = (el: ts.JsxOpeningLikeElement) => [...NAMED].some((n) => attribute(el, n));

export function unnamedButtons(file: string, code: string): string[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    if (opening && BUTTONS.has(opening.tagName.getText()) && !named(opening)
      // The shared components in ui/ pass everything on to the button, also its name.
      && !(file.startsWith('components/ui/') && opening.attributes.properties.some(ts.isJsxSpreadAttribute))
      && !(ts.isJsxElement(node) && node.children.some(hasText))) {
      found.push(`${file}:${source.getLineAndCharacterOfPosition(opening.getStart()).line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('buttons have names', () => {
  it('finds an icon without a name, and accepts a label or a text', () => {
    const unnamed = (jsx: string) => unnamedButtons('x.tsx', `const x = ${jsx};`).length;
    expect(unnamed('<Button title="Edit"><Edit /></Button>')).toBe(1);
    expect(unnamed('<button>{busy ? <Loader /> : <Trash />}</button>')).toBe(1);
    expect(unnamed('<Button aria-label={t("edit")}><Edit /></Button>')).toBe(0);
    expect(unnamed('<Button><Edit /><span className="sr-only">Edit</span></Button>')).toBe(0);
    expect(unnamed('<Button>{t("save")}</Button>')).toBe(0);
    expect(unnamed('<button><img src="a" alt={name} /></button>')).toBe(0);
  });

  it('every button in the app', () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'));
    expect(files.flatMap((f) => unnamedButtons(f, readFileSync(join(SRC, f), 'utf8')))).toEqual([]);
  });
});
