// Seller details in purchase receipts.
//
// Distance selling rules expect the seller to be identifiable on the durable-medium confirmation. The details
// come from admin_settings (Admin → Settings): name, address, organisation number and VAT registration number.
// All values are admin-entered text, so everything is escaped before it reaches the mail HTML.

export type SellerLang = 'sv' | 'en';

export interface SellerInfo {
  name: string;
  address?: string;
  orgNr?: string;
  vatNr?: string;
}

const LABELS = {
  sv: { seller: 'Säljare', address: 'Adress', orgNr: 'Org.nr', vatNr: 'Momsreg.nr' },
  en: { seller: 'Seller', address: 'Address', orgNr: 'Reg. no.', vatNr: 'VAT no.' },
} as const;

/**
 * Plain-text lines for the receipt: "Säljare: Name", "Adress: ...", "Org.nr: ...", "Momsreg.nr: ...".
 * Empty parts are left out. Returns [] when none of address, org. number and VAT number is filled in: the name
 * alone is then just the default placeholder of an unconfigured site and would add nothing to the receipt.
 */
export function sellerLines(seller: SellerInfo, lang: SellerLang): string[] {
  const l = LABELS[lang];
  const address = seller.address?.trim() ?? '';
  const orgNr = seller.orgNr?.trim() ?? '';
  const vatNr = seller.vatNr?.trim() ?? '';
  const name = seller.name.trim();
  if (!address && !orgNr && !vatNr) return [];
  return [
    name && `${l.seller}: ${name}`,
    address && `${l.address}: ${address}`,
    orgNr && `${l.orgNr}: ${orgNr}`,
    vatNr && `${l.vatNr}: ${vatNr}`,
  ].filter((x): x is string => !!x);
}

/** HTML paragraph for the lines (escaped, one line per row), or '' when there are none. */
export function sellerBlockHtml(lines: string[], escape: (s: string) => string): string {
  if (!lines.length) return '';
  return `<p style="margin:16px 0 0;font-size:12px;line-height:1.7;color:#6b7280">${lines.map(escape).join('<br>')}</p>`;
}

/** Footer markers of our mail templates (course/service layout and event layout). */
const FOOTER_MARKERS = [
  '<div style="padding:20px 40px 32px;border-top',
  '<div style="margin-top:32px;padding-top:16px;border-top',
];

/**
 * Inserts a block before the footer of a finished mail, else before `</body>`, else at the end. Never throws.
 * Used for the receipt blocks (seller details, event notices).
 */
export function insertBeforeFooter(html: string, block: string): string {
  if (!block) return html;
  for (const marker of FOOTER_MARKERS) {
    const i = html.indexOf(marker);
    if (i >= 0) return html.slice(0, i) + block + html.slice(i);
  }
  const body = html.lastIndexOf('</body>');
  if (body >= 0) return html.slice(0, body) + block + html.slice(body);
  return html + block;
}

/** Adds the seller block to a finished confirmation mail; unchanged when there is nothing to show. */
export function insertSellerBlock(html: string, seller: SellerInfo, lang: SellerLang, escape: (s: string) => string): string {
  return insertBeforeFooter(html, sellerBlockHtml(sellerLines(seller, lang), escape));
}
