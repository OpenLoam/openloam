/**
 * CSV for exports in admin: comma as delimiter, fields with comma/quotation marks/line breaks are quoted.
 * Names and other texts come from participants. A text that a spreadsheet would read as a formula gets an apostrophe
 * in front, which makes it plain text. Numbers such as -100 are left alone.
 */
export function csvField(v: string | number | null | undefined): string {
  const text = String(v ?? '');
  const s = /^\s*[=+\-@]|^[\t\r]/.test(text) && !/^-?\d+([.,]\d+)?$/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map(csvField).join(',')).join('\n');
}

/** Downloads CSV with a BOM so that Excel reads å/ä/ö correctly. */
export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]): void {
  const blob = new Blob(['﻿' + toCsv(rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** File name part from a title: lowercase, a–z/0–9 and hyphens, at most 40 characters. */
export function slugForFile(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
