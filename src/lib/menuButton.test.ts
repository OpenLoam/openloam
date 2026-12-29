import { describe, expect, it, vi } from 'vitest';
import { parseMenuButtonLabels, serializeMenuButtonLabels } from './menuButton';

// A fixed list, so that the test does not depend on which packs the site has installed.
vi.mock('@/i18n/installedLanguages.generated', () => ({
  PACK_LANGUAGES: [{ code: 'sv', name: 'Svenska', locale: 'sv-SE', help: true }],
}));

describe('the text on the menu button', () => {
  it('is the older single text in every language until texts per language are saved', () => {
    for (const raw of [undefined, null, '', '{', '[]', '{"v":2,"labels":{"sv":"x"}}', '{"v":1,"labels":"x"}']) {
      expect(parseMenuButtonLabels(raw, 'Contact')).toEqual({ sv: 'Contact', en: 'Contact' });
    }
    expect(parseMenuButtonLabels(undefined)).toEqual({ sv: '', en: '' });
  });

  it('keeps an emptied text empty instead of bringing the old one back', () => {
    const raw = serializeMenuButtonLabels({ sv: ' Kontakt ', en: '' });
    expect(parseMenuButtonLabels(raw, 'Contact')).toEqual({ sv: 'Kontakt', en: '' });
  });
});
