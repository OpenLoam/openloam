/**
 * The language's name in the visitor's language, e.g. `languageName('en', 'sv')` ⇒ "Engelska".
 * Uses Intl.DisplayNames so that all language codes work; unknown code ⇒ the code in uppercase.
 */
export function languageName(code: string, uiLanguage: string): string {
  try {
    const name = new Intl.DisplayNames([uiLanguage], { type: 'language' }).of(code);
    if (name && name.toLowerCase() !== code.toLowerCase()) {
      return name.charAt(0).toLocaleUpperCase(uiLanguage) + name.slice(1);
    }
  } catch {
    // Invalid code or missing support in the environment ⇒ fallback below.
  }
  return code.toUpperCase();
}
