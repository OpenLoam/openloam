export type BusinessInfoField = 'name' | 'address' | 'orgNr';

export type BusinessInfo = {
  ownerName: string;
  ownerAddress: string;
  ownerOrgNr: string;
};

/**
 * Which of the seller details required for online sales (name, address,
 * registration number) are missing. The VAT number is optional and never
 * reported here. Only relevant while payments are allowed.
 */
export function missingBusinessInfo(info: BusinessInfo, paymentsAllowed: boolean): BusinessInfoField[] {
  if (!paymentsAllowed) return [];
  const missing: BusinessInfoField[] = [];
  if (!info.ownerName.trim()) missing.push('name');
  if (!info.ownerAddress.trim()) missing.push('address');
  if (!info.ownerOrgNr.trim()) missing.push('orgNr');
  return missing;
}
