import { describe, expect, it } from 'vitest';
import { missingBusinessInfo } from './businessInfo';

const full = { ownerName: 'Acme AB', ownerAddress: 'Gatan 1, Stad', ownerOrgNr: '556000-0000' };

describe('missingBusinessInfo', () => {
  it('reports nothing when payments are off', () => {
    expect(missingBusinessInfo({ ownerName: '', ownerAddress: '', ownerOrgNr: '' }, false)).toEqual([]);
  });
  it('reports nothing when everything is filled in', () => {
    expect(missingBusinessInfo(full, true)).toEqual([]);
  });
  it('lists the missing fields, treating whitespace as empty', () => {
    expect(missingBusinessInfo({ ...full, ownerAddress: '  ', ownerOrgNr: '' }, true)).toEqual(['address', 'orgNr']);
    expect(missingBusinessInfo({ ...full, ownerName: '' }, true)).toEqual(['name']);
  });
});
