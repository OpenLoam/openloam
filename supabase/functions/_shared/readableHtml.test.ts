import { assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { readableHtml } from './readableHtml.ts';

Deno.test('keeps text, structure and links', () => {
  assertEquals(readableHtml('<h2 class="x" style="a">Hi</h2><p>a <a href="https://a.test/?b=1" target="_blank">link</a><br></p>'),
    '<h2>Hi</h2><p>a <a href="https://a.test/?b=1">link</a><br></p>');
  assertEquals(readableHtml('<img src=\'/a.png\' alt="a > b" onerror="x()">'), '<img src="/a.png" alt="a > b">');
  assertEquals(readableHtml('<div data-type="raw-html" data-html="c2VjcmV0"><span>inner</span></div>'), 'inner');
  assertEquals(readableHtml('1 < 2 & 3'), '1 &lt; 2 & 3');
  assertEquals([readableHtml(null), readableHtml(undefined), readableHtml(5)], ['', '', '']);
});

Deno.test('drops scripts, comments and embeds with their addresses', () => {
  assertEquals(readableHtml('a<script>alert("<p>")</script>b<!-- hidden <p>note</p> -->c<STYLE>x</STYLE>d<!doctype html>'), 'abcd');
  assertEquals(readableHtml('<iframe src="https://video.test/secret"></iframe><video><source src="s"></video>x'), '[embedded media][embedded media]x');
  assertEquals(readableHtml('<a href="javascript:x">a</a><a href="mailto:a@b.test">b</a><img src="data:image/png;base64,AAAA">'), '<a>a</a><a>b</a><img>');
  for (const open of ['<script>', '<iframe src="x">', '<!--', '<p title="', '<p']) assertEquals(readableHtml(`a${open}secret`).includes('secret'), false, open);
});

Deno.test('an attribute is never read from inside the value of another', () => {
  assertEquals(readableHtml('<a title="x href=https://evil.test/">a</a>'), '<a>a</a>');
  assertEquals(readableHtml(`<a title=' href="https://evil.test/"' HREF = /ok data-href="/no">a</a>`), '<a href="/ok">a</a>');
  assertEquals(readableHtml('<img alt="say \'src=/x\' > now" src=/a.png/><p>b</p>'), '<img src="/a.png/" alt="say \'src=/x\' > now"><p>b</p>');
  assertEquals(readableHtml('<a href="/first" href="/second">a</a><p =x "y>b</p>'), '<a href="/first">a</a><p>b</p>');
});

Deno.test('letters that grow in lower case do not move the text after an embed', () => {
  assertEquals(readableHtml(`<p>${'İ'.repeat(50)}</p><IFRAME src="x"></IFRAME><p>after</p><script>s</SCRIPT >end`), `<p>${'İ'.repeat(50)}</p>[embedded media]<p>after</p>end`);
});

Deno.test('a broken text of a million characters is quick', () => {
  const start = performance.now();
  for (const part of ['<script>', '<!--', '<', '<a href="', '<p>', '< ', '<a href  ', '</', '<a "', '<a x=', '<p a="', '<iframe></iframe', "='"]) readableHtml(part.repeat(Math.ceil(1_000_000 / part.length)));
  assertEquals(performance.now() - start < 10_000, true);
});
