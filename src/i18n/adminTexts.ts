import i18n from './index';
import enAdmin from './locales/en/admin.json';
import { ADMIN_PACK_TEXTS } from './installedAdminPacks.generated';

/**
 * The `admin` namespace: as large as all other texts together, so it is not in the first load.
 * Import this file (for its side effect) from every lazily loaded part that uses
 * `useTranslation('admin')`; never from something the public pages load at once.
 */
i18n.addResourceBundle('en', 'admin', enAdmin);
for (const [code, texts] of Object.entries(ADMIN_PACK_TEXTS)) {
  if (texts.admin) i18n.addResourceBundle(code, 'admin', texts.admin);
}
