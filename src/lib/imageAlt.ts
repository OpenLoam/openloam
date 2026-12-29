/**
 * Counts <img> in an HTML string that lack alt text (the attribute is missing or is
 * empty/only whitespace). Used by the RichTextEditor to warn the admin.
 * <template> is inert: nothing is loaded or run.
 */
export function countImagesMissingAlt(html: string | null | undefined): number {
  if (!html || !html.includes('<img')) return 0;
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  let count = 0;
  tpl.content.querySelectorAll('img').forEach((img) => {
    if (!(img.getAttribute('alt') ?? '').trim()) count += 1;
  });
  return count;
}
