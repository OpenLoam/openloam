import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyHistoryFilters, escapeLikePattern, subjectPattern, periodStartIso, periodEndExclusiveIso,
  pageRange, pageCount, hasActiveFilters, isMissingColumnError, reuseRecipientType,
  EMPTY_FILTERS, RECIPIENT_TYPES, type HistoryFilters, type FilterBuilder,
} from '@/lib/emailHistory';

class Recorder implements FilterBuilder<Recorder> {
  calls: [string, string, string][] = [];
  eq(c: string, v: string) { this.calls.push(['eq', c, v]); return this; }
  ilike(c: string, v: string) { this.calls.push(['ilike', c, v]); return this; }
  gte(c: string, v: string) { this.calls.push(['gte', c, v]); return this; }
  lt(c: string, v: string) { this.calls.push(['lt', c, v]); return this; }
}

const f = (over: Partial<HistoryFilters>): HistoryFilters => ({ ...EMPTY_FILTERS, ...over });

describe('emailHistory filters', () => {
  it('adds no conditions for empty filters', () => {
    expect(applyHistoryFilters(new Recorder(), EMPTY_FILTERS, true).calls).toEqual([]);
  });

  it('maps every filter to a database condition', () => {
    const q = applyHistoryFilters(new Recorder(), f({
      type: 'nyheter', source: 'campaign', recipientType: 'course', courseId: 'c1',
      from: '2026-12-01', to: '2026-12-31', search: 'Jul',
    }), true);
    const cols = q.calls.map((c) => `${c[0]}:${c[1]}`);
    expect(cols).toEqual([
      'eq:email_type', 'eq:source', 'eq:recipient_type', 'eq:course_id', 'gte:sent_at', 'lt:sent_at', 'ilike:subject',
    ]);
    expect(q.calls.find((c) => c[0] === 'ilike')?.[2]).toBe('%Jul%');
  });

  it('ignores the source filter when the column is missing', () => {
    const q = applyHistoryFilters(new Recorder(), f({ source: 'welcome', type: 'kursinfo' }), false);
    expect(q.calls).toEqual([['eq', 'email_type', 'kursinfo']]);
  });

  it('escapes LIKE wildcards in the search text', () => {
    expect(escapeLikePattern('100%_a\\b')).toBe('100\\%\\_a\\\\b');
    expect(subjectPattern('  50% rabatt ')).toBe('%50\\% rabatt%');
    expect(subjectPattern('   ')).toBeNull();
  });

  it('turns local dates into an inclusive start and an exclusive end', () => {
    const start = new Date(periodStartIso('2026-12-18') as string);
    const end = new Date(periodEndExclusiveIso('2026-12-18') as string);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getDate()).toBe(18);
    expect(start.getHours()).toBe(0);
    expect(end.getDate()).toBe(19);
    expect(end.getHours()).toBe(0);
    expect(periodEndExclusiveIso('2026-12-31') && new Date(periodEndExclusiveIso('2026-12-31') as string).getFullYear()).toBe(2027);
    expect(periodStartIso('')).toBeNull();
    expect(periodEndExclusiveIso('nonsense')).toBeNull();
  });

  it('computes page ranges and counts', () => {
    expect(pageRange(0)).toEqual([0, 19]);
    expect(pageRange(2)).toEqual([40, 59]);
    expect(pageRange(-1)).toEqual([0, 19]);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(20)).toBe(1);
    expect(pageCount(21)).toBe(2);
  });

  it('detects active filters', () => {
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters(f({ search: 'x' }))).toBe(true);
  });

  it('recognises missing-column errors', () => {
    expect(isMissingColumnError({ code: '42703' })).toBe(true);
    expect(isMissingColumnError({ code: 'PGRST204' })).toBe(true);
    expect(isMissingColumnError({ message: 'column sent_emails.source does not exist' })).toBe(true);
    expect(isMissingColumnError({ code: '42501', message: 'denied' })).toBe(false);
    expect(isMissingColumnError(null)).toBe(false);
  });

  it('preselects recipients on reuse only when they can be restored exactly', () => {
    expect(reuseRecipientType('all', null)).toBe('all');
    expect(reuseRecipientType('all_including_leads', null)).toBe('all_including_leads');
    expect(reuseRecipientType('course', 'c1')).toBe('course');
    // never a silent widening to all users or all leads
    expect(reuseRecipientType('course', null)).toBeNull();
    expect(reuseRecipientType('campaign_leads', null)).toBeNull();
    expect(reuseRecipientType('participants', 'c1')).toBeNull();
    expect(reuseRecipientType('service_buyers', null)).toBeNull();
    expect(reuseRecipientType('newsletter', null)).toBeNull();
  });
});

describe('emailHistory search and sources', () => {
  it('removes PostgREST * wildcards from the search text', () => {
    expect(subjectPattern('a*b')).toBe('%ab%');
    expect(subjectPattern('***')).toBe('%%');
  });

  it('every literal recipient_type written to sent_emails is known to the filter and both languages', () => {
    const root = join(__dirname, '../../supabase/functions');
    const used = new Set<string>();
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
          const src = readFileSync(p, 'utf8');
          if (!src.includes('sent_emails')) continue;
          for (const m of src.matchAll(/recipient_type:\s*'([a-z_]+)'/g)) used.add(m[1]);
        }
      }
    };
    walk(root);
    expect(used.size).toBeGreaterThan(0);
    const sv = JSON.parse(readFileSync(join(__dirname, '../../language-packs/sv/locales/admin.json'), 'utf8')).email.recipientTypes;
    const en = JSON.parse(readFileSync(join(__dirname, '../i18n/locales/en/admin.json'), 'utf8')).email.recipientTypes;
    for (const v of used) {
      expect(RECIPIENT_TYPES as readonly string[]).toContain(v);
      expect(sv[v]).toBeTruthy();
      expect(en[v]).toBeTruthy();
    }
  });
});
