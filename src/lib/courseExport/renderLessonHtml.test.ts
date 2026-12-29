import { describe, expect, it } from 'vitest';
import { renderLessonHtml, renderSafeHtml } from './sanitize';

const enc = (s: string) => btoa(encodeURIComponent(s));

describe('renderLessonHtml', () => {
  it('removes scripts, on* attributes and javascript: URLs', () => {
    const out = renderLessonHtml(
      '<p onclick="x()">hej<script>alert(1)</script></p><a href="javascript:alert(1)">l</a><img src=x onerror=alert(1)>',
    );
    expect(out).not.toMatch(/script|onclick|onerror|javascript:/i);
    expect(out).toContain('hej');
  });

  it('cleans raw-html blocks with scripts in data-html', () => {
    const evil = `<div data-type="raw-html" data-html="${enc('<img src=x onerror=alert(1)><script>1</script>')}"><b>ok</b></div>`;
    const out = renderLessonHtml(evil);
    expect(out).not.toContain('data-html');
    expect(out).not.toMatch(/script|onerror/i);
    expect(out).toContain('<b>ok</b>');
  });

  it('keeps ordinary formatting and images', () => {
    const html = '<h2>Rubrik</h2><p>Text <strong>fet</strong> <em>kursiv</em></p><ul><li>a</li></ul><img src="https://x.se/a.png" alt="bild"><a href="https://x.se" target="_blank">l</a><table><tr><td>1</td></tr></table>';
    const out = renderLessonHtml(html);
    expect(out).toContain('<h2>Rubrik</h2>');
    expect(out).toContain('<strong>fet</strong>');
    expect(out).toContain('<img src="https://x.se/a.png" alt="bild">');
    expect(out).toContain('<td>1</td>');
  });

  it('gives images without alt an empty alt (WCAG 1.1.1) but leaves existing alt text alone', () => {
    const out = renderLessonHtml('<img src="https://x.se/a.png"><img src="https://x.se/b.png" alt="beskrivning"><img src="https://x.se/c.png" alt="">');
    expect(out).toContain('<img src="https://x.se/a.png" alt="">');
    expect(out).toContain('alt="beskrivning"');
    expect(out.match(/alt=""/g)).toHaveLength(2);
  });

  it('keeps Bunny and YouTube iframes', () => {
    const bunny = 'https://iframe.mediadelivery.net/embed/123/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const yt = 'https://www.youtube.com/embed/dQw4w9WgXcQ';
    const out = renderLessonHtml(`<iframe src="${bunny}" allowfullscreen></iframe><iframe src="${yt}" allow="fullscreen"></iframe>`);
    expect(out).toContain(bunny);
    expect(out).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'); // rewritten on display
    expect(out).not.toContain(yt);
  });

  it('removes iframes with an unknown host or non-https src', () => {
    const out = renderLessonHtml(
      '<iframe src="https://evil.example/x"></iframe><iframe src="javascript:alert(1)"></iframe><iframe src="data:text/html,<script>1</script>"></iframe><iframe srcdoc="<script>1</script>"></iframe>',
    );
    expect(out).not.toContain('iframe');
  });

  it('keeps booking/map/audio iframes with sandbox, and replaces the author\'s sandbox', () => {
    const cal = 'https://cal.com/anna/30min';
    const map = 'https://www.google.com/maps/embed?pb=1';
    const out = renderLessonHtml(`<iframe src="${cal}" sandbox="allow-top-navigation"></iframe><iframe src="${map}"></iframe><iframe src="https://www.youtube.com/embed/abc" sandbox="allow-scripts"></iframe>`);
    const tpl = document.createElement('template');
    tpl.innerHTML = out;
    const [a, b, c] = Array.from(tpl.content.querySelectorAll('iframe'));
    expect(a.getAttribute('src')).toBe(cal);
    expect(a.getAttribute('sandbox')).not.toContain('top-navigation');
    expect(a.getAttribute('sandbox')).toContain('allow-forms');
    expect(b.getAttribute('sandbox')).toContain('allow-popups');
    expect(c.hasAttribute('sandbox')).toBe(false);
  });

  it('filters allow on sandboxed embeds but leaves video untouched', () => {
    const run = (tag: string) => {
      const tpl = document.createElement('template');
      tpl.innerHTML = renderLessonHtml(tag);
      return tpl.content.querySelector('iframe')!;
    };
    expect(run('<iframe src="https://cal.com/anna" allow="camera; microphone; autoplay"></iframe>').getAttribute('allow')).toBe('autoplay');
    expect(run('<iframe src="https://cal.com/anna" allow="camera; geolocation; payment"></iframe>').hasAttribute('allow')).toBe(false);
    expect(run('<iframe src="https://www.youtube.com/embed/abc" allow="camera; autoplay"></iframe>').getAttribute('allow')).toBe('camera; autoplay');
  });

  it('removes iframes from similar hosts and wrong paths', () => {
    const out = renderLessonHtml(
      '<iframe src="https://evilcal.com/x"></iframe><iframe src="https://www.google.com/search?q=x"></iframe><iframe src="https://open.spotify.com/track/1"></iframe><iframe src="http://calendly.com/x"></iframe>',
    );
    expect(out).not.toContain('iframe');
  });

  it('gives an empty string for empty input', () => {
    expect(renderLessonHtml(null)).toBe('');
    expect(renderLessonHtml('')).toBe('');
  });
});

describe('protocol-relative iframe', () => {
  it('is kept and gets https', () => {
    expect(renderLessonHtml('<iframe src="//www.youtube.com/embed/abc"></iframe>')).toContain('src="https://www.youtube-nocookie.com/embed/abc"');
  });
});

describe('renderSafeHtml (typical page content)', () => {
  it('is renderLessonHtml with click-to-load', () => {
    const html = '<p>a</p><iframe src="https://www.youtube.com/embed/abc"></iframe>';
    expect(renderLessonHtml(html)).toContain('<iframe');
    expect(renderSafeHtml(html)).toBe(renderLessonHtml(html, { gate: true }));
  });

  it('preserves blog/service content: headings, links, images, tables, quotes, code and video', () => {
    const vimeo = 'https://player.vimeo.com/video/76979871';
    const html =
      `<h1>H1</h1><h3>H3</h3><p>Text <a href="/kontakt">intern</a> <a href="mailto:a@b.test">mejl</a> <a href="https://x.se" target="_blank" rel="noopener">ext</a></p>` +
      `<blockquote>cit</blockquote><pre><code>kod</code></pre><ol><li>1</li></ol>` +
      `<img src="https://x.se/a.png" alt="b" width="100"><table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>` +
      `<iframe src="${vimeo}" allowfullscreen></iframe>`;
    const out = renderSafeHtml(html);
    for (const part of ['<h1>H1</h1>', '<h3>H3</h3>', 'href="/sv/contact"', 'href="mailto:a@b.test"', 'target="_blank"', '<blockquote>cit</blockquote>', '<code>kod</code>', '<ol>', 'width="100"', '<th>A</th>', vimeo]) {
      expect(out).toContain(part);
    }
  });

  it('gives target=_blank links noopener/noreferrer and removes other target values', () => {
    const out = renderSafeHtml('<a href="https://x.se" target="_blank">a</a><a href="https://x.se" target="_top">b</a>');
    expect(out).toContain('target="_blank" rel="noopener noreferrer"');
    expect(out).not.toContain('_top');
  });

  it('removes scripts, on* attributes and javascript: URLs also in page content', () => {
    const out = renderSafeHtml('<div onmouseover="x()"><script>1</script><a href="JaVaScRiPt:alert(1)">a</a><svg onload=alert(1)></svg><form action="javascript:1"><button formaction="javascript:1">x</button></form></div>');
    expect(out).not.toMatch(/<script|onmouseover|onload|javascript:/i);
  });
});

describe('old addresses in saved texts', () => {
  const html = '<p><a href="/integritet">P</a><a href="/kurser/x?code=A#b">K</a><a href="//evil.example/om">E</a><a href="https://other.example/om">O</a></p>';
  it('lead straight to the new address when shown, and are not changed when saved', () => {
    expect([...renderSafeHtml(html).matchAll(/href="([^"]*)"/g)].map((m) => m[1]))
      .toEqual(['/sv/privacy', '/sv/courses/x?code=A#b', '//evil.example/om', 'https://other.example/om']);
    expect(renderLessonHtml(html)).toContain('href="/integritet"');
  });
});
