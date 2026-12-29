import { describe, expect, it } from 'vitest';
import { DEFAULT_TAX_PROFILE } from '@/lib/taxProfile';
import {
  courseCompanyNetCents, coursePagePrice, formValuesFromProfile, invoiceAmounts, invoiceTargetBody, isValidOrgNr, KNOWN_INVOICE_ERRORS,
  validateInvoiceForm,
} from './invoiceOrder';

const good = { name: 'Test AB', orgNr: '556677-8899', address: 'Gatan 1, 111 22 Stad', email: 'e@test.test', reference: '' };

describe('validateInvoiceForm', () => {
  it('accepts valid details and an optional reference', () => {
    expect(validateInvoiceForm(good, DEFAULT_TAX_PROFILE)).toEqual({});
  });
  it('points out every invalid field', () => {
    const errors = validateInvoiceForm({ name: '', orgNr: '1', address: 'x', email: 'fel', reference: 'x'.repeat(101) }, DEFAULT_TAX_PROFILE);
    expect(errors).toEqual({
      name: 'invalid_company_name', orgNr: 'invalid_org_nr', address: 'invalid_address',
      email: 'invalid_email', reference: 'invalid_reference',
    });
  });
});

describe('isValidOrgNr', () => {
  it('Swedish org.nr and SE VAT', () => {
    expect(isValidOrgNr('556677-8899', 'SE')).toBe(true);
    expect(isValidOrgNr('SE556677889901', 'SE')).toBe(true);
    expect(isValidOrgNr('5566', 'SE')).toBe(false);
  });
  it('other country: careful check', () => {
    expect(isValidOrgNr('DE 123456789', 'DE')).toBe(true);
    expect(isValidOrgNr('<b>', 'DE')).toBe(false);
  });
});

describe('invoiceAmounts', () => {
  it('adds the profile\'s rate', () => {
    expect(invoiceAmounts(80000, DEFAULT_TAX_PROFILE)).toEqual({ netCents: 80000, taxRate: 25, taxCents: 20000, grossCents: 100000 });
  });
  it('no tax when the profile is not registered', () => {
    expect(invoiceAmounts(80000, { ...DEFAULT_TAX_PROFILE, registered: false }).grossCents).toBe(80000);
  });
});

describe('formValuesFromProfile', () => {
  it('reads the profile\'s columns and tolerates missing ones', () => {
    expect(formValuesFromProfile({ company_name: 'A', invoice_email: 'a@b.test' }))
      .toEqual({ name: 'A', orgNr: '', address: '', email: 'a@b.test', reference: '' });
    expect(formValuesFromProfile(null).name).toBe('');
  });
});

describe('invoiceTargetBody', () => {
  it('service ⇒ serviceId', () => {
    expect(invoiceTargetBody({ kind: 'service', serviceId: 's1' })).toEqual({ serviceId: 's1' });
  });
  it('course ⇒ courseId, cohortId and purchase type (default course)', () => {
    expect(invoiceTargetBody({ kind: 'course', courseId: 'c1', cohortId: 'h1' }))
      .toEqual({ courseId: 'c1', cohortId: 'h1', purchaseType: 'course' });
    expect(invoiceTargetBody({ kind: 'course', courseId: 'c1', cohortId: 'h1', purchaseType: 'bundle' }).purchaseType).toBe('bundle');
  });
  it('the course errors from the server have their own text', () => {
    for (const code of ['already_enrolled', 'enrollment_removed', 'cohort_full', 'invalid_cohort']) {
      expect(KNOWN_INVOICE_ERRORS).toContain(code);
    }
  });
});

describe('courseCompanyNetCents', () => {
  const course = { price_cents: 125000, price_company_cents: 90000 as number | null, coaching_price_cents: 250000 };
  it('an own company price applies to the course', () => {
    expect(courseCompanyNetCents(course, 'course', DEFAULT_TAX_PROFILE)).toBe(90000);
  });
  it('if missing, the net is calculated from the private price (25% incl.)', () => {
    expect(courseCompanyNetCents({ ...course, price_company_cents: null }, 'course', DEFAULT_TAX_PROFILE)).toBe(100000);
    expect(courseCompanyNetCents({ ...course, price_company_cents: undefined }, 'course', DEFAULT_TAX_PROFILE)).toBe(100000);
  });
  it('package with coaching: net from the package price', () => {
    expect(courseCompanyNetCents(course, 'bundle', DEFAULT_TAX_PROFILE)).toBe(200000);
    expect(courseCompanyNetCents({ ...course, coaching_price_cents: 0 }, 'bundle', DEFAULT_TAX_PROFILE)).toBeNull();
  });
  it('without tax the price is as stated', () => {
    expect(courseCompanyNetCents({ ...course, price_company_cents: null }, 'course', { ...DEFAULT_TAX_PROFILE, registered: false })).toBe(125000);
  });
});

describe('coursePagePrice', () => {
  const course = { price_cents: 125000, price_company_cents: 90000 as number | null, coaching_price_cents: 250000 };
  it('private: the price as stated, no excl. basis', () => {
    expect(coursePagePrice(course, 'course', false, DEFAULT_TAX_PROFILE)).toEqual({ cents: 125000, basis: undefined });
    expect(coursePagePrice(course, 'bundle', false, DEFAULT_TAX_PROFILE)).toEqual({ cents: 250000, basis: undefined });
  });
  it('company: own company price excl. VAT', () => {
    expect(coursePagePrice(course, 'course', true, DEFAULT_TAX_PROFILE)).toEqual({ cents: 90000, basis: 'excl' });
  });
  it('company without own price: the net from the private price (333.33 kr incl. ⇒ 266.66 kr), the package likewise', () => {
    const c = { price_cents: 33333, price_company_cents: null, coaching_price_cents: 62500 };
    expect(coursePagePrice(c, 'course', true, DEFAULT_TAX_PROFILE).cents).toBe(26666);
    expect(coursePagePrice(c, 'bundle', true, DEFAULT_TAX_PROFILE).cents).toBe(50000);
  });
  it('company without tax: the price as stated', () => {
    const c = { price_cents: 125000, price_company_cents: null, coaching_price_cents: 0 };
    expect(coursePagePrice(c, 'course', true, { ...DEFAULT_TAX_PROFILE, registered: false }).cents).toBe(125000);
  });
});
