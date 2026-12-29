import { assertEquals } from 'jsr:@std/assert@1';
import { invoicePending, isInvoicePending, INVOICE_PENDING_ERROR } from './invoicePending.ts';

Deno.test('only status invoiced counts as a pending invoice', () => {
  assertEquals(isInvoicePending('invoiced'), true);
  for (const s of ['paid', 'free', 'pending', 'removed', 'failed', 'refunded', 'cancelled', null, undefined]) {
    assertEquals(isInvoicePending(s), false);
  }
});

Deno.test('invoicePending responds 409 invoice_pending with CORS', async () => {
  const res = invoicePending({ 'Access-Control-Allow-Origin': '*' });
  assertEquals(res.status, 409);
  assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*');
  assertEquals(res.headers.get('Content-Type'), 'application/json');
  assertEquals(await res.json(), { error: INVOICE_PENDING_ERROR });
});
