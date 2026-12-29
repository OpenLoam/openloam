import { describe, it, expect } from 'vitest';
import {
  EXTERNAL_MODULE_LIST, MODULE_LIST, adminTabAudience, isAdminTabEnabled, isAdminTabVisible, isNavItemEnabled, isPathEnabled, moduleForCampaignItemType, moduleForPath,
} from './registry';
import { EXTERNAL_MODULE_IDS, MODULE_IDS, allEnabled } from './settings';

const off = (...ids: (typeof MODULE_IDS)[number][]) => ({ ...allEnabled(), ...Object.fromEntries(ids.map((i) => [i, false])) });

describe('module registry', () => {
  it('has one entry per module id', () => {
    expect(MODULE_LIST.map((m) => m.id)).toEqual([...MODULE_IDS]);
  });

  it('with everything on, all tabs, menu items and routes are available', () => {
    const on = allEnabled();
    for (const m of MODULE_LIST) {
      m.adminTabs.forEach((t) => expect(isAdminTabEnabled(on, t)).toBe(true));
      m.navItems.forEach((n) => expect(isNavItemEnabled(on, n)).toBe(true));
      m.routes.forEach((r) => expect(isPathEnabled(on, r.replace(':slug', 'x'))).toBe(true));
    }
  });

  it('a disabled module hides its admin tabs', () => {
    expect(isAdminTabEnabled(off('blog'), 'blogg')).toBe(false);
    expect(isAdminTabEnabled(off('courses'), 'kurser')).toBe(false);
    expect(isAdminTabEnabled(off('courses'), 'blogg')).toBe(true);
    expect(isAdminTabEnabled(off('events', 'reviews', 'newsletter', 'campaigns', 'services'), 'installningar')).toBe(true);
  });

  it('the email tab is shown while mailings or automatic emails are on', () => {
    expect(isAdminTabEnabled(off('newsletter'), 'epost')).toBe(true);
    expect(isAdminTabEnabled(off('automations'), 'epost')).toBe(true);
    expect(isAdminTabEnabled(off('newsletter', 'automations'), 'epost')).toBe(false);
  });

  it('a disabled module hides its menu items', () => {
    expect(isNavItemEnabled(off('services'), 'services')).toBe(false);
    expect(isNavItemEnabled(off('community'), 'community')).toBe(false);
    expect(isNavItemEnabled(off('community'), 'blog')).toBe(true);
    expect(isNavItemEnabled(off('blog'), 'about')).toBe(true);
  });

  it('a disabled module closes its routes, including language aliases', () => {
    expect(isPathEnabled(off('courses'), '/kurser')).toBe(false);
    expect(isPathEnabled(off('courses'), '/courses/min-kurs')).toBe(false);
    expect(isPathEnabled(off('community'), '/community')).toBe(false);
    expect(isPathEnabled(off('community'), '/gemenskap')).toBe(false);
    expect(isPathEnabled(off('campaigns'), '/campaign/x')).toBe(false);
    expect(isPathEnabled(off('blog'), '/blogg/inlagg')).toBe(false);
  });

  it('routes without an owning module are never touched', () => {
    const none = off(...MODULE_IDS);
    for (const p of ['/', '/om', '/kontakt', '/login', '/admin', '/app', '/app/kurs/x', '/avregistrering', '/integritet']) {
      expect(moduleForPath(p)).toBeUndefined();
      expect(isPathEnabled(none, p)).toBe(true);
    }
  });

  it('campaign item types belong to the right module', () => {
    expect(moduleForCampaignItemType('course')).toBe('courses');
    expect(moduleForCampaignItemType('service')).toBe('services');
    expect(moduleForCampaignItemType('event')).toBe('events');
    expect(moduleForCampaignItemType('blog_post')).toBe('blog');
    expect(moduleForCampaignItemType('okand')).toBeUndefined();
  });

  it('the payments module owns the tabs Betalningar and Kuponger', () => {
    expect(isAdminTabEnabled(off('payments'), 'betalningar')).toBe(false);
    expect(isAdminTabEnabled(off('payments'), 'kuponger')).toBe(false);
    expect(isAdminTabEnabled(off('payments'), 'fakturor')).toBe(false);
    expect(isAdminTabEnabled(off('payments'), 'kurser')).toBe(true);
    expect(isAdminTabEnabled(allEnabled(), 'kuponger')).toBe(true);
  });
});

describe('the tabs\' audience', () => {
  const admin = { isAdmin: true };
  const instructor = { isAdmin: false };

  it('unknown and new tabs are admin-only by default', () => {
    expect(adminTabAudience('ny-flik')).toBe('admin');
    expect(adminTabAudience('installningar')).toBe('admin');
    expect(adminTabAudience('connections')).toBe('admin');
  });

  it('the instructor sees only courses, reflections, reviews, participants and media', () => {
    const on = allEnabled();
    const all = ['tjanster', 'traffar', 'kurser', 'reflektioner', 'omdomen', 'deltagare', 'betalningar',
      'kampanjer', 'kuponger', 'epost', 'blogg', 'sidor', 'media', 'design', 'connections', 'installningar'];
    expect(all.filter((t) => isAdminTabVisible(on, t, instructor))).toEqual(['kurser', 'reflektioner', 'omdomen', 'deltagare', 'media']);
    expect(all.every((t) => isAdminTabVisible(on, t, admin))).toBe(true);
  });

  it('a disabled module hides the tab also for the instructor', () => {
    expect(isAdminTabVisible(off('courses'), 'kurser', instructor)).toBe(false);
    expect(isAdminTabVisible(off('courses'), 'kurser', admin)).toBe(false);
    expect(isAdminTabVisible(off('courses'), 'deltagare', instructor)).toBe(true);
  });
});

describe('modules whose switch is stored elsewhere', () => {
  const role = { isAdmin: true };

  it('has one entry per id, and no tab shared with an ordinary module', () => {
    expect(EXTERNAL_MODULE_LIST.map((m) => m.id)).toEqual([...EXTERNAL_MODULE_IDS]);
    const ordinary = MODULE_LIST.flatMap((m) => m.adminTabs);
    for (const m of EXTERNAL_MODULE_LIST) for (const tab of m.adminTabs) expect(ordinary).not.toContain(tab);
  });

  it('the Fees tab follows only the value the caller passes, and is hidden without one', () => {
    expect(isAdminTabVisible(allEnabled(), 'avgifter', role)).toBe(false);
    expect(isAdminTabVisible(allEnabled(), 'avgifter', role, { instructorFees: false })).toBe(false);
    expect(isAdminTabVisible(off(...MODULE_IDS), 'avgifter', role, { instructorFees: true })).toBe(true);
    expect(isAdminTabVisible(allEnabled(), 'avgifter', { isAdmin: false }, { instructorFees: true })).toBe(true);
    // A value put in the `modules` JSON by hand has no effect.
    expect(isAdminTabVisible({ ...allEnabled(), instructorFees: true } as never, 'avgifter', role)).toBe(false);
  });
});
