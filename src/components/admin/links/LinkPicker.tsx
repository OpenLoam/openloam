import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, FileSearch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useHasInstructorPages } from '@/hooks/useHasInstructorPages';
import { useLinkTargets } from '@/hooks/useLinkTargets';
import { useModules } from '@/hooks/useModules';
import { languageName, type AppLanguage } from '@/lib/languages';
import {
  BUILTIN_TARGETS, LINK_GROUPS, onlyInOtherLanguage, STORED_GROUPS, targetPath, targetTitle, type LinkRef, type LinkTarget,
} from '@/lib/linkTargets';
import { sanitizeHref } from '@/lib/navigation';
import { noteInput } from '@/lib/unsavedChanges';
import { cn } from '@/lib/utils';
import { useTargetTitle } from './useTargetTitle';

/** Shown per group; the rest is found by searching. */
const MAX_PER_GROUP = 30;

/** The lists, mounted (and therefore fetched) only while the picker is open. */
function PickerList({ lang, current, onPick }: { lang: AppLanguage; current: LinkRef | null; onPick: (path: string) => void }) {
  const { t } = useTranslation('admin');
  const [search, setSearch] = useState('');
  const { lists, isLoading, failed } = useLinkTargets(STORED_GROUPS);
  const { isPathEnabled } = useModules();
  const hasInstructors = useHasInstructorPages(true);
  const title = useTargetTitle(lang);
  const words = search.trim().toLowerCase();

  const listed = (target: LinkTarget) =>
    // Campaigns that are not running are left out, and so is the instructor list while it is a 404.
    target.state !== 'inactive' && (target.id !== 'instructors' || target.group !== 'builtin' || hasInstructors)
    && !!sanitizeHref(targetPath(target, lang));
  const matches = (target: LinkTarget) => !words
    || [title(target), ...Object.values(target.titles), targetPath(target, lang)].some((text) => text.toLowerCase().includes(words));
  const groups = LINK_GROUPS
    .map((group) => ({ group, found: ((group === 'builtin' ? BUILTIN_TARGETS : lists[group]) ?? []).filter((x) => listed(x) && matches(x)) }))
    .filter(({ found }) => found.length > 0);
  const total = groups.reduce((n, { found }) => n + found.length, 0);

  return (
    <Command shouldFilter={false} label={t('linkPicker.search')}>
      <CommandInput autoFocus value={search} onValueChange={setSearch} placeholder={t('linkPicker.search')} />
      <p role="status" className={cn('px-3 py-2 text-xs text-muted-foreground', !isLoading && total > 0 && 'sr-only')}>
        {isLoading ? t('linkPicker.loading') : total === 0 ? t('linkPicker.none') : t('linkPicker.count', { count: total })}
      </p>
      {failed.length > 0 && (
        <p role="alert" className="px-3 py-2 text-xs text-destructive">
          {t('linkPicker.failed', { types: failed.map((group) => t(`linkPicker.groups.${group}`)).join(', ') })}
        </p>
      )}
      <CommandList label={t('linkPicker.list')}>
        {groups.map(({ group, found }) => (
          <CommandGroup key={group} heading={t(`linkPicker.groups.${group}`)}>
            {found.slice(0, MAX_PER_GROUP).map((target) => {
              const path = targetPath(target, lang);
              const other = onlyInOtherLanguage(target, lang);
              const chosen = current?.group === group && current.id === target.id;
              const notes = [
                target.state === 'draft' && t('common.draft'),
                !isPathEnabled(path) && t('linkPicker.moduleOff'),
                other && languageName(other),
              ].filter(Boolean).join(' · ');
              return (
                <CommandItem key={target.id} value={`${group}:${target.id}`} onSelect={() => onPick(path)} className="gap-2">
                  <Check className={cn('w-4 h-4 shrink-0', !chosen && 'invisible')} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{title(target)}{chosen && <span className="sr-only"> ({t('linkPicker.chosen')})</span>}</span>
                    <span className="block truncate text-xs">{path}</span>
                  </span>
                  {notes && <span className="shrink-0 text-xs">{notes}</span>}
                </CommandItem>
              );
            })}
            {found.length > MAX_PER_GROUP && (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">{t('linkPicker.more', { count: found.length - MAX_PER_GROUP })}</p>
            )}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

/** The button "Choose a page" with a searchable list of the site's own pages. Used by `LinkField`. */
export function LinkPicker({ lang, current, onPick, label, className }: {
  lang: AppLanguage; current: LinkRef | null; onPick: (path: string) => void;
  /** The field's name, for screen readers. */
  label: string;
  className?: string;
}) {
  const { t } = useTranslation('admin');
  const [open, setOpen] = useState(false);
  return (
    // modal: otherwise the list can't be scrolled with the wheel inside a dialog.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className={cn('shrink-0', className)} title={t('linkPicker.choose')} aria-label={`${t('linkPicker.choose')}: ${label}`}>
          <FileSearch className="w-4 h-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-2rem))] p-0" aria-label={t('linkPicker.choose')} data-nothing-to-save>
        <PickerList lang={lang} current={current} onPick={(path) => { noteInput(); onPick(path); setOpen(false); }} />
      </PopoverContent>
    </Popover>
  );
}
