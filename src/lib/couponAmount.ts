// Conversion between kronor (the form) and öre (the database) for coupons.
// A fixed discount is stored in öre; a percentage discount is stored as an integer percent.

/** Parses a krona amount as text ("49,5" or "49.5"). Invalid ⇒ NaN. */
export function parseAmount(input: string): number {
  const normalized = input.trim().replace(/\s/g, '').replace(',', '.');
  if (normalized === '') return NaN;
  return Number(normalized);
}

/** Kronor (text) ⇒ whole öre, rounded. Invalid ⇒ NaN. */
export function kronorToCents(input: string): number {
  const kronor = parseAmount(input);
  return Number.isFinite(kronor) ? Math.round(Number((kronor * 100).toPrecision(12))) : NaN;
}

/** Öre ⇒ kronor as text for editing (4950 ⇒ "49.5"). */
export function centsToKronorInput(cents: number): string {
  return String(Math.round(cents) / 100);
}

/** The value sent to `upsert_coupon` (`p_discount_value`). */
export function couponValueToStored(type: string, input: string): number {
  return type === 'percent' ? parseInt(input, 10) : kronorToCents(input);
}

/** The value shown in the form when editing. */
export function couponValueToInput(type: string, stored: number): string {
  return type === 'percent' ? String(stored) : centsToKronorInput(stored);
}
