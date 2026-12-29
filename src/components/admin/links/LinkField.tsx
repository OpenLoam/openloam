import { useMemo, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, FileCheck } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/useAuth';
import { useLinkChecks } from '@/hooks/useLinkTargets';
import { useSettled } from '@/hooks/useSettled';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import type { AppLanguage } from '@/lib/languages';
import { parseLink } from '@/lib/linkTargets';
import { publicSiteUrl } from '@/lib/publicSiteUrl';
import { cn } from '@/lib/utils';
import { useLinkLanguage } from './linkLanguage';
import { LinkPicker } from './LinkPicker';
import { useTargetTitle } from './useTargetTitle';

/** Which page the link leads to, or what is wrong with it. Nothing for other sites and unknown addresses. */
function LinkStatus({ id, href, lang }: { id: string; href: string; lang: AppLanguage }) {
  const { t } = useTranslation('admin');
  const { isAdmin } = useAuth();
  const settled = useSettled(href);
  const check = useLinkChecks(useMemo(() => [settled], [settled]))(settled);
  const title = useTargetTitle(lang);
  const shown = settled === href ? check : null;
  const page = shown?.target ? `${t(`linkPicker.types.${shown.ref.group}`)}: ${title(shown.target)}` : '';
  // An instructor does not see others' drafts, so a page that is missing for them may be one.
  const problem = shown?.problem === 'missing' && !isAdmin ? 'missingOrDraft' : shown?.problem;
  return (
    <p id={id} role="status" className={cn('text-xs', problem ? 'text-amber-700' : 'text-muted-foreground', !page && !problem && 'sr-only')}>
      {page && <span className="flex items-start gap-1.5"><FileCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />{page}</span>}
      {problem && (
        <span className="flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />{t(`linkPicker.problems.${problem}`)}
        </span>
      )}
    </p>
  );
}

/**
 * A link field: type an address, or choose one of the site's own pages. The value is always plain text, a
 * path (`/…`) or `https://…`; the caller checks typed addresses with `sanitizeHref` as before and shows the error.
 *
 * Works anywhere a controlled input does, also inside a list item. The label is the caller's
 * (`<Label htmlFor={id}>`); `label` repeats it for the button's name.
 */
export function LinkField({ id, label, value, onChange, lang: ownLang, absolute = false, small = false, invalid, placeholder, ...input }: {
  id: string;
  label: string;
  value: string;
  onChange: (href: string) => void;
  /** The language of what is being edited. Left out ⇒ `LinkLanguageContext`, then the interface's. */
  lang?: AppLanguage;
  /** Chosen pages get the site's full address, for texts read outside the site (emails). */
  absolute?: boolean;
  small?: boolean;
  invalid?: boolean;
  placeholder?: string;
  maxLength?: number;
  autoFocus?: boolean;
  onBlur?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const lang = useLinkLanguage(ownLang);
  const siteUrl = publicSiteUrl(useSiteSettings().siteUrl);
  const current = useMemo(() => parseLink(value, siteUrl), [value, siteUrl]);
  return (
    <div className="space-y-1.5 min-w-0 flex-1">
      <div className="flex gap-2">
        <Input
          {...input} id={id} value={value} placeholder={placeholder} className={cn(small && 'h-7 text-sm')}
          aria-invalid={invalid || undefined} aria-describedby={`${id}-target`} onChange={(e) => onChange(e.target.value)}
        />
        <LinkPicker
          lang={lang} current={current} label={label} className={cn(small && 'h-7 px-2')}
          onPick={(path) => onChange(absolute ? `${siteUrl.replace(/\/+$/, '')}${path}` : path)}
        />
      </div>
      <LinkStatus id={`${id}-target`} href={value} lang={lang} />
    </div>
  );
}
