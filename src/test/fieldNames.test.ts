import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// A field must have a name for screen readers: a `<Label htmlFor>` with the field's `id`, a label around it,
// `aria-label` or `aria-labelledby`. A label that only stands next to the field belongs to nothing.
const SRC = resolve(__dirname, '..');
const FIELDS = new Set(['input', 'select', 'textarea', 'Input', 'Textarea', 'PasswordInput', 'SelectTrigger', 'Switch', 'Checkbox', 'Slider']);
const LABELS = new Set(['label', 'Label']);

const attribute = (el: ts.JsxOpeningLikeElement, name: string) => el.attributes.properties
  .find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name);
const has = (el: ts.JsxOpeningLikeElement, names: string[]) => names.some((n) => attribute(el, n));
/** Hidden file inputs are opened by a button with a name of its own. */
const hidden = (el: ts.JsxOpeningLikeElement) => /hidden/.test(`${attribute(el, 'type')?.initializer?.getText()} ${attribute(el, 'className')?.initializer?.getText()}`)
  || has(el, ['hidden', 'aria-hidden']);

export function nameless(file: string, code: string): { fields: string[]; labels: string[] } {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const at = (node: ts.Node) => `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const fields: string[] = [];
  const labels: string[] = [];
  /** Returns whether the node holds a field, or something unknown that may be one. */
  const visit = (node: ts.Node, inLabel: boolean): boolean => {
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    const tag = opening?.tagName.getText() ?? '';
    const isLabel = LABELS.has(tag);
    let holdsField = FIELDS.has(tag) || tag === 'RadioGroupItem' || (ts.isJsxExpression(node) && node.expression?.getText() === 'children');
    if (opening && FIELDS.has(tag) && !inLabel && !hidden(opening) && !has(opening, ['id', 'aria-label', 'aria-labelledby'])
      && !opening.attributes.properties.some(ts.isJsxSpreadAttribute)) fields.push(at(opening));
    ts.forEachChild(node, (child) => { holdsField = visit(child, inLabel || isLabel) || holdsField; });
    if (opening && isLabel && !holdsField && !has(opening, ['htmlFor', 'id'])) labels.push(at(opening));
    return holdsField;
  };
  visit(source, false);
  return { fields, labels };
}

describe('fields have names', () => {
  it('finds a field or a label that stands alone', () => {
    const check = (jsx: string) => {
      const { fields, labels } = nameless('x.tsx', `const x = ${jsx};`);
      return [fields.length, labels.length];
    };
    expect(check('<div><Label>Name</Label><Input value={v} onChange={(e) => set(e.target.value)} /></div>')).toEqual([1, 1]);
    expect(check('<div><Label htmlFor="name">Name</Label><Input id="name" /></div>')).toEqual([0, 0]);
    expect(check('<label><input type="checkbox" /> Yes</label>')).toEqual([0, 0]);
    expect(check('<Switch aria-label={t("on")} />')).toEqual([0, 0]);
    expect(check('<input type="file" className="hidden" />')).toEqual([0, 0]);
  });

  it('every field and label in the app', () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx') && !f.startsWith('components/ui/'));
    const found = files.map((f) => nameless(f, readFileSync(join(SRC, f), 'utf8')));
    expect(found.flatMap((r) => r.fields)).toEqual([]);
    expect(found.flatMap((r) => r.labels)).toEqual([]);
  });
});
