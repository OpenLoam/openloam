import { describe, it, expect } from 'vitest';
import { buildPrivacyHtml, RETENTION, type PrivacyContext } from './privacyPolicy';
import svIntegritet from '@/i18n/locales/sv/integritet.json';
import enIntegritet from '@/i18n/locales/en/integritet.json';

const off = { stripe: false, bunny: false, cal: false, discord: false, turnstile: false, analytics: false };
const ctx = (over: Partial<PrivacyContext> = {}, active: Partial<typeof off> = {}): PrivacyContext => ({
  lang: 'sv', ownerName: 'Firma AB', ownerOrgNr: '556000-0000', ownerAddress: 'Gatan 1', contactEmail: 'a@b.test', botName: 'bot',
  ...over, active: { ...off, ...active },
});

describe('buildPrivacyHtml', () => {
  it('includes the line about embedded content (cookiesEmbeds) in both languages', () => {
    expect(buildPrivacyHtml(ctx())).toContain(svIntegritet.cookiesEmbeds);
    expect(buildPrivacyHtml(ctx({ lang: 'en' }))).toContain(enIntegritet.cookiesEmbeds);
  });

  it('fyller i personuppgiftsansvarig ur sajtens uppgifter', () => {
    const html = buildPrivacyHtml(ctx());
    expect(html).toContain('Firma AB, organisationsnummer 556000-0000, adress Gatan 1, e-post a@b.test');
    expect(html).not.toContain('{{');
  });

  it('omits empty details and escapes values', () => {
    const html = buildPrivacyHtml(ctx({ ownerName: 'A & <B>', ownerOrgNr: '', ownerAddress: '' }));
    expect(html).toContain('A &amp; &lt;B&gt;, e-post a@b.test är personuppgiftsansvarig');
    expect(html).not.toContain('organisationsnummer');
  });

  it('lists only active sub-processors', () => {
    const base = buildPrivacyHtml(ctx());
    expect(base).toContain('Supabase');
    expect(base).toContain('Vercel');
    expect(base).toContain('Resend');
    for (const name of ['Stripe', 'Bunny', 'Cal.com', 'Discord', 'Cloudflare', 'Google']) expect(base).not.toContain(name);
    const all = buildPrivacyHtml(ctx({}, { stripe: true, bunny: true, cal: true, discord: true, turnstile: true, analytics: true }));
    for (const name of ['Stripe', 'Bunny', 'Cal.com', 'Discord', 'Cloudflare', 'Google Analytics']) expect(all).toContain(name);
    expect(all).toContain('Boten bot');
  });

  it('mentions comments from the previous blog only when there are any', () => {
    for (const [lang, dict] of [['sv', svIntegritet], ['en', enIntegritet]] as const) {
      const base = ctx({ lang });
      expect(buildPrivacyHtml(base)).not.toContain(dict.retentionComments);
      expect(buildPrivacyHtml({ ...base, active: { ...base.active, commentArchive: true } })).toContain(`<p>${dict.retentionComments}</p>`);
    }
  });

  it('says that fee invoices and card payments are kept only when instructor fees have been set up', () => {
    for (const [lang, start, years, card] of [
      ['sv', 'Om du är utbildare och har fakturerats avgifter', 'i 10 år efter slutet av det kalenderår då fakturan', 'För avgifter som betalats med kort'],
      ['en', 'If you are an instructor and have been invoiced for fees', 'for 10 years after the end of the calendar year in which the invoice', 'For fees paid by card'],
    ] as const) {
      const base = ctx({ lang, purchaseYears: 10 });
      expect(buildPrivacyHtml(base)).not.toContain(start);
      const html = buildPrivacyHtml({ ...base, active: { ...base.active, instructorFees: true } });
      expect(html).toContain(`<p>${start}`);
      expect(html).toContain(years);
      expect(html).toContain(card);
      expect(html).not.toContain('{{');
    }
  });

  it('names the email service in use, in the list and in the table', () => {
    for (const [lang, dict] of [['sv', svIntegritet], ['en', enIntegritet]] as const) {
      const base = ctx({ lang });
      const brevo = buildPrivacyHtml({ ...base, active: { ...base.active, mailProvider: 'brevo' } });
      expect(brevo).toContain(`<li>${dict.shareBrevo}</li>`);
      expect(brevo).toContain(`<td>Brevo</td><td>${dict.roleProcessor}</td><td>${dict.whereBrevo}</td>`);
      expect(brevo).not.toContain('Resend');
      // The table repeats two sentences of the approved text, word for word.
      expect(dict.shareBrevo).toContain(dict.whereBrevo);
      const resend = buildPrivacyHtml({ ...base, active: { ...base.active, mailProvider: 'resend' } });
      expect(resend).toBe(buildPrivacyHtml(base));
      expect(resend).not.toContain('Brevo');
    }
  });

  it('lists the Stripe Connect platform as a sub-processor only when it is active', () => {
    const base = ctx({}, { stripe: true });
    expect(buildPrivacyHtml(base)).not.toContain('Stripe Connect');
    const sv = buildPrivacyHtml({ ...base, active: { ...base.active, stripePlatform: 'Plattform <X>' } });
    expect(sv).toContain('Plattform &lt;X&gt; – plattform som förmedlar betalningarna');
    const en = buildPrivacyHtml({ ...base, lang: 'en', active: { ...base.active, stripePlatform: 'Plat' } });
    expect(en).toContain('Plat – platform that relays payments');
    expect(sv).not.toContain('{{');
    // Without the payments module nothing is shown, even if the platform is specified.
    const off2 = ctx({}, {});
    expect(buildPrivacyHtml({ ...off2, active: { ...off2.active, stripePlatform: 'Plat' } })).not.toContain('Stripe Connect');
  });

  it('numbers the sections consecutively even when sections are omitted', () => {
    const nums = (h: string) => [...h.matchAll(/<h3>(\d+)\./g)].map((m) => Number(m[1]));
    expect(nums(buildPrivacyHtml(ctx()))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(nums(buildPrivacyHtml(ctx({}, { discord: true })))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  });

  it('English gives English text and profile link in the right language', () => {
    const html = buildPrivacyHtml(ctx({ lang: 'en' }));
    expect(html).toContain('<h2>Privacy Policy</h2>');
    expect(html).toContain('href="/app/profile"');
    expect(buildPrivacyHtml(ctx())).toContain('href="/app/profil"');
  });

  it('sv and en have the same keys', () => {
    expect(Object.keys(enIntegritet).sort()).toEqual(Object.keys(svIntegritet).sort());
  });

  describe('processing table and module sections', () => {
    const rows = (h: string, title: string) => {
      const sec = h.split('<h3>').find((x) => x.includes(title)) ?? '';
      return (sec.match(/<tr>/g) ?? []).length - 1; // minus the header row
    };

    it('shows base rows without modules and no module-specific rows', () => {
      const html = buildPrivacyHtml(ctx());
      expect(html).toContain('Ändamål, rättslig grund och lagringstid');
      expect(rows(html, 'Ändamål, rättslig grund')).toBe(3);
      for (const x of ['Intresseanmälningar', 'Anmälan till träffar', 'Tjänstebokningar', 'Omdömen som publiceras', 'personliga mål']) {
        expect(html).not.toContain(x);
      }
    });

    it('adds rows per module', () => {
      const html = buildPrivacyHtml({ ...ctx(), active: { ...off, campaigns: true, events: true, services: true, reviews: true, bunny: true, stripe: true } });
      expect(rows(html, 'Ändamål, rättslig grund')).toBe(10);
      for (const x of ['Intresseanmälningar (leads)', 'Anmälan till träffar', 'Tjänstebokningar', 'Omdömen som publiceras med namn', 'personliga mål', 'Köp, betalningar']) {
        expect(html).toContain(x);
      }
      const en = buildPrivacyHtml({ ...ctx({ lang: 'en' }), active: { ...off, campaigns: true, reviews: true } });
      expect(en).toContain('Sign-ups (leads)');
      expect(en).toContain('Reviews published with your name');
    });

    it('mentions the instructors\' public pages only when there is one', () => {
      for (const [lang, text] of [['sv', 'Publika sidor där utbildare presenterar sig'], ['en', 'Public pages where instructors present themselves']] as const) {
        expect(buildPrivacyHtml({ ...ctx({ lang }), active: { ...off, instructorPages: true } })).toContain(text);
        expect(buildPrivacyHtml({ ...ctx({ lang }), active: off })).not.toContain(text);
      }
    });

    it('uses the decided retention times in both languages', () => {
      expect(RETENTION).toEqual({ leadMonths: 24, mailLogMonths: 12, eventMonths: 12, bookingYears: 3 });
      const sv = buildPrivacyHtml({ ...ctx(), active: { ...off, campaigns: true } });
      expect(sv).toContain('24 månader utan aktivitet');
      expect(sv).toContain('<td>12 månader.');
      expect(sv).toContain('spärr');
      expect(sv).not.toContain('{{');
      const en = buildPrivacyHtml({ ...ctx({ lang: 'en' }), active: { ...off, campaigns: true } });
      expect(en).toContain('24 months without activity');
      expect(en).toContain('<td>12 months.');
    });

    it('shows the configured retention times for leads and mail logs', () => {
      const retention = { leadsMonths: 6, logsMonths: 3 };
      const sv = buildPrivacyHtml({ ...ctx(), active: { ...off, campaigns: true }, retention });
      expect(sv).toContain('6 månader utan aktivitet');
      expect(sv).toContain('<td>3 månader.');
      expect(sv).not.toContain('24 månader utan aktivitet');
      const en = buildPrivacyHtml({ ...ctx({ lang: 'en' }), active: { ...off, campaigns: true }, retention });
      expect(en).toContain('6 months without activity');
      expect(en).toContain('<td>3 months.');
    });

    it('uses the number of years set for purchase records everywhere', () => {
      for (const [lang, seven, ten] of [['sv', /\b7 år\b/g, /\b10 år\b/g], ['en', /\b7 years\b/g, /\b10 years\b/g]] as const) {
        const html = buildPrivacyHtml({ ...ctx({ lang, purchaseYears: 10 }), active: { ...off, stripe: true, services: true, events: true } });
        // Left: the sentence that says what Swedish law requires.
        expect(html.match(seven)).toHaveLength(1);
        expect(html.match(ten)!.length).toBeGreaterThanOrEqual(4);
        expect(html).not.toContain('{{');
      }
    });

    it('shows how long purchase records are kept, 7 years unless set otherwise', () => {
      const active = { ...off, stripe: true };
      expect(buildPrivacyHtml({ ...ctx(), active })).toContain('<td>7 år efter slutet av det kalenderår då köpet gjordes (bokföringslagen kräver 7);');
      expect(buildPrivacyHtml({ ...ctx({ lang: 'en' }), active, purchaseYears: 10 }))
        .toContain('<td>10 years after the end of the calendar year of the purchase (the Swedish Accounting Act requires 7);');
    });

    it('uses the retention times for events and bookings (decision 2026-12-13)', () => {
      const active = { ...off, events: true, services: true };
      const sv = buildPrivacyHtml({ ...ctx(), active });
      expect(sv).toContain('12 månader efter träffens datum');
      expect(sv).toContain('3 år efter bokad tid eller efter din förfrågan om ingen tid bokades');
      expect(sv).not.toContain('Så länge kontot finns; betalningsunderlag');
      expect(sv).not.toContain('{{');
      const en = buildPrivacyHtml({ ...ctx({ lang: 'en' }), active });
      expect(en).toContain('12 months after the event date');
      expect(en).toContain('3 years after the booked time or after your request if no time was booked');
    });

    it('gives every sub-processor role, country and transfer basis', () => {
      const all = { stripe: true, bunny: true, cal: true, discord: true, turnstile: true, analytics: true, stripePlatform: 'Plat' };
      const html = buildPrivacyHtml({ ...ctx(), active: { ...off, ...all } });
      const sec = html.split('<h3>').find((x) => x.includes('Roller, land och överföring')) ?? '';
      expect((sec.match(/<tr>/g) ?? []).length - 1).toBe(10);
      expect(sec).toContain('Data Privacy Framework');
      expect(sec).toContain('standardavtalsklausuler (SCC)');
      expect(sec).toContain('självständigt personuppgiftsansvarig för bland annat bedrägeriförebyggande');
      expect(sec).toContain('Självständigt personuppgiftsansvarig för ditt Discord-konto');
      expect(sec).toContain('den region vi valt');
      const base = buildPrivacyHtml(ctx());
      const baseSec = base.split('<h3>').find((x) => x.includes('Roller, land och överföring')) ?? '';
      expect((baseSec.match(/<tr>/g) ?? []).length - 1).toBe(3);
    });

    it('escapes the platform\'s name in the provider table', () => {
      const html = buildPrivacyHtml({ ...ctx(), active: { ...off, stripe: true, stripePlatform: '<img src=x>' } });
      expect(html).not.toContain('<img src=x>');
      expect(html).toContain('<td>&lt;img src=x&gt;</td>');
    });

    it('has the same number of cells per row (the table is complete)', () => {
      const html = buildPrivacyHtml({ ...ctx({ lang: 'en' }), active: { ...off, campaigns: true, events: true, services: true, reviews: true, stripe: true, bunny: true } });
      for (const tr of html.match(/<tr>.*?<\/tr>/g) ?? []) {
        const n = (tr.match(/<t[dh]>/g) ?? []).length;
        expect([3, 4]).toContain(n);
      }
    });
  });
});
