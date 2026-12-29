import { describe, expect, it } from 'vitest';
import { cleanLessonHtml, renderLessonHtml, renderSafeHtml } from './sanitize';

// Lesson and page HTML can't ask for a password or cover the site, whether it is saved, imported or shown.
const paths: [string, (html: string) => string][] = [
  ['cleanLessonHtml', (html) => cleanLessonHtml(html)!],
  ['renderLessonHtml', renderLessonHtml],
  ['renderSafeHtml', renderSafeHtml],
];
const rawBlock = (html: string) => `<div data-type="raw-html" data-html="${btoa(encodeURIComponent(html))}"></div>`;
const decode = (html: string) => decodeURIComponent(atob(/data-html="([^"]*)"/.exec(html)![1]));

describe.each(paths)('%s', (_name, clean) => {
  it('removes fields, and keeps text and the checkboxes of a checklist', () => {
    const html = clean('<form action="https://evil.test"><p>Log in</p><input name="user"><input type="password"><textarea>x</textarea><select><option>a</option></select><input type="checkbox" checked=""></form>');
    expect(html).toContain('<p>Log in</p>');
    expect(html).toContain('type="checkbox"');
    expect(html).not.toMatch(/<form|password|name="user"|<textarea|<select|<option/);
  });

  it('removes what lifts an element out of the text, and keeps the rest of the style', () => {
    for (const position of ['fixed', 'FIXED', 'sticky', 'absolute', 'fixed !important']) {
      const html = clean(`<div style="position: ${position}; top: 0; color: red">x</div>`);
      expect(html).not.toMatch(/position/i);
      expect(html).toContain('color: red');
    }
    expect(clean('<div style="position: relative">x</div>')).toContain('relative');
    expect(clean('<div class="fixed md:absolute !sticky inset-0 my-box fixed-width">x</div>')).toBe('<div class="inset-0 my-box fixed-width">x</div>');
  });
});

it('cleans the raw HTML block that the editor decodes', () => {
  const inner = decode(cleanLessonHtml(rawBlock('<div style="position:fixed;color:red"><input type="password">Hi</div>'))!);
  expect(inner).toContain('Hi');
  expect(inner).not.toMatch(/fixed|input/);
});

it('a film can still fill its box, and only there', () => {
  const film = '<iframe src="https://player.vimeo.com/video/1" style="position:absolute;top:0;width:100%"></iframe>';
  expect(renderLessonHtml(`<div style="position:relative;padding-top:56%">${film}</div>`)).toMatch(/<iframe[^>]*absolute/);
  expect(renderLessonHtml(`<div>${film}</div>`)).not.toMatch(/absolute/);
});
