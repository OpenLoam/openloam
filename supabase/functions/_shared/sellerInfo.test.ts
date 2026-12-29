// Deno test: deno test --allow-env supabase/functions/_shared/sellerInfo.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { insertBeforeFooter, insertSellerBlock, sellerBlockHtml, sellerLines } from './sellerInfo.ts';
import { escapeHtml } from './escapeHtml.ts';

const FULL = { name: 'Firma AB', address: 'Gatan 1, 111 22 Stad', orgNr: '556000-0000', vatNr: 'SE556000000001' };

Deno.test('sellerLines: all details in Swedish and English', () => {
  assertEquals(sellerLines(FULL, 'sv'), [
    'Säljare: Firma AB', 'Adress: Gatan 1, 111 22 Stad', 'Org.nr: 556000-0000', 'Momsreg.nr: SE556000000001',
  ]);
  assertEquals(sellerLines(FULL, 'en')[3], 'VAT no.: SE556000000001');
});

Deno.test('sellerLines: empty parts are left out, and nothing at all without address, org. nr and VAT nr', () => {
  assertEquals(sellerLines({ name: 'Firma AB', orgNr: '556000-0000', vatNr: ' ' }, 'sv'), ['Säljare: Firma AB', 'Org.nr: 556000-0000']);
  assertEquals(sellerLines({ name: 'Site Admin' }, 'sv'), []);
  assertEquals(sellerLines({ name: 'Site Admin', address: '', orgNr: '  ', vatNr: '' }, 'sv'), []);
});

Deno.test('sellerBlockHtml: escapes everything, empty for no lines', () => {
  const html = sellerBlockHtml(sellerLines({ ...FULL, name: '<script>x</script> & Co' }, 'sv'), escapeHtml);
  assert(!html.includes('<script>'));
  assert(html.includes('&lt;script&gt;'));
  assert(html.includes('<br>'));
  assertEquals(sellerBlockHtml([], escapeHtml), '');
});

Deno.test('insertBeforeFooter: course footer, event footer, </body>, end; unchanged for an empty block', () => {
  const courseFooter = '<div>a</div><div style="padding:20px 40px 32px;border-top:1px">f</div>';
  assertEquals(insertBeforeFooter(courseFooter, '[X]'), '<div>a</div>[X]<div style="padding:20px 40px 32px;border-top:1px">f</div>');
  const eventFooter = '<p>a</p><div style="margin-top:32px;padding-top:16px;border-top:1px">f</div>';
  assertEquals(insertBeforeFooter(eventFooter, '[X]'), '<p>a</p>[X]<div style="margin-top:32px;padding-top:16px;border-top:1px">f</div>');
  assertEquals(insertBeforeFooter('<body>a</body>', '[X]'), '<body>a[X]</body>');
  assertEquals(insertBeforeFooter('a', '[X]'), 'a[X]');
  assertEquals(insertBeforeFooter('a', ''), 'a');
});

Deno.test('insertSellerBlock: mail unchanged when the seller details are not filled in', () => {
  const html = '<div style="padding:20px 40px 32px;border-top:1px">f</div>';
  assertEquals(insertSellerBlock(html, { name: 'Site Admin' }, 'sv', escapeHtml), html);
  assert(insertSellerBlock(html, FULL, 'sv', escapeHtml).includes('Org.nr: 556000-0000'));
});
