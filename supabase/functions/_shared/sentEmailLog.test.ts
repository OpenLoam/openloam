import { assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { insertSentEmail, isMissingSourceColumn, type SentEmailClient, type SentEmailRow } from './sentEmailLog.ts';

const ROW: SentEmailRow = {
  subject: 'Hej', html: '<p>x</p>', recipient_type: 'all', recipient_count: 1, succeeded: 1, failed: 0, email_type: 'nyheter',
};

type Result = { data: { id?: string } | null; error: { code?: string; message?: string } | null };

/** Fake client: `results` are returned in order, payloads are recorded. */
function fake(results: Result[]) {
  const payloads: Record<string, unknown>[] = [];
  let i = 0;
  const next = () => Promise.resolve(results[Math.min(i++, results.length - 1)]);
  const client: SentEmailClient = {
    from: () => ({
      insert: (row) => {
        payloads.push(row);
        const thenable = {
          select: () => ({ single: next }),
          then: (res: (v: Result) => unknown, rej: (e: unknown) => unknown) => next().then(res, rej),
        };
        return thenable as unknown as ReturnType<ReturnType<SentEmailClient['from']>['insert']>;
      },
    }),
  };
  return { client, payloads };
}

Deno.test('writes source on the first attempt', async () => {
  const { client, payloads } = fake([{ data: null, error: null }]);
  const res = await insertSentEmail(client, ROW, 'manual');
  assertEquals(res.error, null);
  assertEquals(payloads.length, 1);
  assertEquals(payloads[0].source, 'manual');
});

Deno.test('retries without source when the column is missing (PGRST204 and 42703)', async () => {
  for (const code of ['PGRST204', '42703']) {
    const { client, payloads } = fake([{ data: null, error: { code, message: 'x' } }, { data: null, error: null }]);
    const res = await insertSentEmail(client, ROW, 'welcome');
    assertEquals(res.error, null);
    assertEquals(payloads.length, 2);
    assertEquals('source' in payloads[1], false);
    assertEquals(payloads[1].subject, 'Hej');
  }
});

Deno.test('retry keeps returning the id when requested', async () => {
  const { client, payloads } = fake([
    { data: null, error: { code: 'PGRST204', message: "Could not find the 'source' column" } },
    { data: { id: 'abc' }, error: null },
  ]);
  const res = await insertSentEmail(client, ROW, 'campaign', { returnId: true });
  assertEquals(res.data?.id, 'abc');
  assertEquals(payloads.length, 2);
});

Deno.test('other errors are returned without a retry', async () => {
  const { client, payloads } = fake([{ data: null, error: { code: '42501', message: 'permission denied' } }]);
  const res = await insertSentEmail(client, ROW, 'manual');
  assertEquals(res.error?.code, '42501');
  assertEquals(payloads.length, 1);
});

Deno.test('isMissingSourceColumn', () => {
  assertEquals(isMissingSourceColumn(null), false);
  assertEquals(isMissingSourceColumn({ message: 'column "source" of relation "sent_emails" does not exist' }), true);
  assertEquals(isMissingSourceColumn({ code: '23514', message: 'violates check constraint' }), false);
});

Deno.test('writes the English version, and drops it first when its columns are missing', async () => {
  const row = { ...ROW, subject_en: 'Hello', html_en: '<p>Hi</p>' };
  const ok = fake([{ data: null, error: null }]);
  await insertSentEmail(ok.client, row, 'manual');
  assertEquals(ok.payloads.length, 1);
  assertEquals(ok.payloads[0].html_en, '<p>Hi</p>');

  const missing = fake([
    { data: null, error: { code: 'PGRST204', message: "Could not find the 'html_en' column" } },
    { data: null, error: null },
  ]);
  const res = await insertSentEmail(missing.client, row, 'manual');
  assertEquals(res.error, null);
  assertEquals(missing.payloads.length, 2);
  assertEquals('html_en' in missing.payloads[1], false);
  assertEquals(missing.payloads[1].source, 'manual');
});

Deno.test('drops English columns and then source when neither migration has run', async () => {
  const row = { ...ROW, subject_en: 'Hello', html_en: '<p>Hi</p>' };
  const e = { code: '42703', message: 'column does not exist' };
  const { client, payloads } = fake([{ data: null, error: e }, { data: null, error: e }, { data: null, error: null }]);
  const res = await insertSentEmail(client, row, 'manual');
  assertEquals(res.error, null);
  assertEquals(payloads.length, 3);
  assertEquals('source' in payloads[2], false);
  assertEquals('html_en' in payloads[2], false);
});
