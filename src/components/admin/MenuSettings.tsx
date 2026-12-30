import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Check, CornerDownRight, Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { sameFormValues } from '@/lib/leaveGuard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { NAVIGATION_QUERY_KEY, useNavigation } from '@/hooks/useNavigation';
import { useNavPages } from '@/hooks/useNavPages';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { useLinkTargets } from '@/hooks/useLinkTargets';
import { LinkField } from '@/components/admin/links/LinkField';
import { targetTitle } from '@/lib/linkTargets';
import { useAdminSettings } from '@/hooks/useAdminSettings';
import { MenuButtonSettings } from './MenuButtonSettings';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { HEADER_LAYOUTS, HEADER_LINK_STYLES, type DesignTokens } from '@/lib/designTokens';
import { withHeaderNav } from '@/lib/headerNav';
import { fetchLatestDesignTokens } from '@/lib/designTokensDb';
import { SegRadio } from './design/controls';
import { translatedOpts } from './design/controlsUtils';
import { useModules } from '@/hooks/useModules';
import { MODULE_REGISTRY } from '@/modules/registry';
import type { ModuleId } from '@/modules/settings';
import {
  DEFAULT_NAVIGATION, MAX_CHILD_ITEMS, MAX_LABEL_LENGTH, MAX_TOP_ITEMS, MODULE_NAV_TARGETS, NAV_ITEM_TYPES,
  NAVIGATION_KEY, blockPageSlug, blockPageTarget, parseNavigation, sanitizeHref, serializeNavigation,
  type Navigation, type NavItem, type NavItemType,
  fallbackLabel,
} from '@/lib/navigation';
import { languageName, pageLanguages, type AppLanguage } from '@/lib/languages';
import { useLanguages } from '@/hooks/useLanguages';

/** Path in the tree: [index] on the first level, [index, childIndex] in a submenu. */
type Path = [number] | [number, number];

const MODULE_TARGETS = Object.keys(MODULE_NAV_TARGETS) as ModuleId[];

function isValid(item: NavItem): boolean {
  if (item.type === 'external') return !!sanitizeHref(item.target);
  return !!item.target;
}

/**
 * Admin → Design → Meny: edits the main menu (`admin_settings.navigation`).
 * Add, remove, move and make submenus (at most two levels).
 * Saved with its own button, independent of the theme.
 */
export function MenuSettings() {
  const { t } = useTranslation('admin');
  const { t: tNav } = useTranslation('nav');
  const queryClient = useQueryClient();
  const { navigation, isLoaded } = useNavigation();
  const pages = useNavPages();
  const { enabled } = useModules();
  const { defaultLanguage } = useDefaultLanguage();
  const [form, setForm] = useState<Navigation>(navigation);
  const { enabled: enabledLanguages } = useLanguages();
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => { setForm(navigation); }, [navigation]);

  // The header's layout and link style live in design_tokens but are edited here.
  const { data: adminSettings } = useAdminSettings();
  const { tokens, isLoaded: tokensLoaded } = useDesignTokens();
  const savedNav = useMemo(
    () => ({ layout: tokens.header.layout ?? 'standard', linkStyle: tokens.header.linkStyle ?? 'plain' }) as const,
    [tokens.header.layout, tokens.header.linkStyle],
  );
  const [headerNav, setHeaderNav] = useState<{ layout: NonNullable<DesignTokens['header']['layout']>; linkStyle: NonNullable<DesignTokens['header']['linkStyle']> }>(savedNav);
  useEffect(() => { setHeaderNav(savedNav); }, [savedNav]);
  const headerNavDirty = headerNav.layout !== savedNav.layout || headerNav.linkStyle !== savedNav.linkStyle;

  const { data: campaigns = [] } = useQuery({
    queryKey: ['admin-menu-campaigns'],
    queryFn: async () => {
      const { data, error } = await supabase.from('campaigns').select('slug, name').order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60 * 1000,
  });

  // Own pages: fetched when the menu has one, or when a list of pages is opened.
  const [pagesWanted, setPagesWanted] = useState(false);
  const hasOwnPage = form.items.some((i) => [i, ...(i.children ?? [])].some((x) => x.type === 'page' && blockPageSlug(x.target)));
  const { lists: { page: ownPages } } = useLinkTargets(pagesWanted || hasOwnPage ? ['page'] : []);
  /** Known only once the pages have been read. */
  const isHiddenPage = (item: NavItem) => {
    const slug = item.type === 'page' && blockPageSlug(item.target);
    return !!slug && !!ownPages && !ownPages.some((p) => p.id === slug && p.state === 'public');
  };
  const ownPageLabel = (target: string): NavItem['label'] => {
    const page = ownPages?.find((p) => p.id === blockPageSlug(target));
    const titles = Object.entries(page?.titles ?? {}).map(([lang, title]) => [lang, (title ?? '').slice(0, MAX_LABEL_LENGTH)]);
    return { sv: '', en: '', ...Object.fromEntries(titles) };
  };
  /** The menu stores an own page's name, unlike a built-in page's. A label written by hand is kept. */
  const choosePage = (item: NavItem, target: string): Partial<NavItem> => {
    const [before, after] = [ownPageLabel(item.target), ownPageLabel(target)];
    const label = (lang: AppLanguage) => (item.label[lang] && item.label[lang] !== before[lang] ? item.label[lang] : after[lang] ?? '');
    const languages = [...new Set([...Object.keys(item.label), ...Object.keys(after)])];
    return { target, label: { sv: '', en: '', ...Object.fromEntries(languages.map((lang) => [lang, label(lang)])) } };
  };

  const navDirty = useMemo(() => !sameFormValues(form, navigation), [form, navigation]);
  const dirty = navDirty || headerNavDirty;
  useUnsavedGuard(dirty, 'menu');
  const allValid = form.items.every((i) => isValid(i) && (i.children ?? []).every(isValid));

  const defaultTarget = (type: NavItemType): string => {
    if (type === 'page') return pages[0]?.id ?? '';
    if (type === 'module') return MODULE_TARGETS[0];
    if (type === 'campaign') return campaigns[0]?.slug ?? '';
    return '';
  };

  const newItem = (): NavItem => ({ type: 'page', target: defaultTarget('page'), label: { sv: '', en: '' } });

  // ── Tree operations (immutable) ────────────────────────────────────────
  const update = (fn: (items: NavItem[]) => NavItem[]) =>
    setForm((f) => ({ v: 1, items: fn(f.items.map((i) => ({ ...i, children: i.children ? [...i.children] : undefined }))) }));

  const listAt = (items: NavItem[], path: Path): NavItem[] =>
    path.length === 1 ? items : (items[path[0]].children ??= []);

  const patchItem = (path: Path, p: Partial<NavItem>) => update((items) => {
    const list = listAt(items, path);
    const idx = path[path.length - 1];
    list[idx] = { ...list[idx], ...p };
    return items;
  });

  const move = (path: Path, dir: -1 | 1) => update((items) => {
    const list = listAt(items, path);
    const i = path[path.length - 1];
    const j = i + dir;
    if (j < 0 || j >= list.length) return items;
    [list[i], list[j]] = [list[j], list[i]];
    return items;
  });

  const remove = (path: Path) => update((items) => {
    listAt(items, path).splice(path[path.length - 1], 1);
    if (path.length === 2 && items[path[0]].children?.length === 0) items[path[0]].children = undefined;
    return items;
  });

  const addTop = () => update((items) => [...items, newItem()]);
  const addChild = (i: number) => update((items) => {
    items[i].children = [...(items[i].children ?? []), newItem()];
    return items;
  });

  /** Writes only layout/link style: reads the latest `design_tokens` and touches nothing else (the Tema tab may have unsaved changes). */
  const saveHeaderNav = async (): Promise<string | null> => {
    const latest = (await fetchLatestDesignTokens()) ?? tokens;
    const next = withHeaderNav(latest, headerNav);
    const { error } = await supabase.from('admin_settings').upsert({
      key: 'design_tokens', value: JSON.stringify(next), updated_at: new Date().toISOString(),
    });
    if (error) return error.message;
    queryClient.invalidateQueries({ queryKey: ['admin-design-tokens'] });
    // The saved header is read from here: until it has arrived the form would count as unsaved.
    await queryClient.invalidateQueries({ queryKey: ['design-tokens'] });
    return null;
  };

  const saveNavigation = async (): Promise<string | null> => {
    // Same parser as the read: what is saved is exactly what is shown.
    const clean = parseNavigation(serializeNavigation(form));
    const { error } = await supabase.from('admin_settings').upsert({
      key: NAVIGATION_KEY, value: serializeNavigation(clean), updated_at: new Date().toISOString(),
    });
    if (error) return error.message;
    queryClient.setQueryData(NAVIGATION_QUERY_KEY, clean);
    return null;
  };

  const handleSave = async () => {
    setSaving(true);
    const failed = (headerNavDirty ? await saveHeaderNav() : null) ?? (navDirty ? await saveNavigation() : null);
    setSaving(false);
    if (failed) { toast.error(t('common.saveFailed', { msg: failed })); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2500);
  };

  // ── Rendering ──────────────────────────────────────────────────────────
  const builtinLabel = (item: NavItem, lang: AppLanguage): string => {
    const opts = { lng: lang };
    if (item.type === 'module') {
      const m = MODULE_NAV_TARGETS[item.target as ModuleId];
      return m ? tNav(m.labelKey, opts) : '';
    }
    if (item.type === 'page') {
      const p = pages.find((x) => x.id === item.target);
      return p?.labelKey ? tNav(p.labelKey, opts) : p?.label?.[lang] ?? '';
    }
    return '';
  };

  const renderTarget = (item: NavItem, path: Path, id: string) => {
    const onChange = (target: string) => patchItem(path, { target });
    if (item.type === 'external') {
      const invalid = item.target !== '' && !sanitizeHref(item.target);
      return (
        <div className="space-y-1">
          {/* One address for all visitors: the site's default language. */}
          <LinkField id={id} label={item.label[defaultLanguage] || fallbackLabel(item.label, defaultLanguage) || t('menu.untitled')} lang={defaultLanguage} value={item.target}
            placeholder={t('menu.hrefPlaceholder')} maxLength={500} invalid={invalid || !item.target} onChange={onChange} />
          {(invalid || !item.target) && <p className="text-xs text-destructive">{t('menu.invalidHref')}</p>}
        </div>
      );
    }
    const options: { value: string; label: string; note?: string }[] =
      item.type === 'page' ? pages.map((p) => ({ value: p.id, label: p.labelKey ? tNav(p.labelKey) : p.label?.sv ?? p.id }))
      : item.type === 'module' ? MODULE_TARGETS.map((m) => ({
        value: m, label: t(MODULE_REGISTRY[m].labelKey), note: enabled[m] === false ? t('menu.moduleOff') : undefined,
      }))
      : campaigns.map((c) => ({ value: c.slug, label: c.name || c.slug }));
    if (item.type === 'page') {
      options.push(...(ownPages ?? []).map((p) => ({
        value: blockPageTarget(p.id), label: targetTitle(p, defaultLanguage), note: p.state === 'draft' ? t('common.draft') : undefined,
      })));
    }
    // A saved target that no longer exists (e.g. a deleted campaign) is still shown.
    if (item.target && !options.some((o) => o.value === item.target)) {
      options.push({ value: item.target, label: blockPageSlug(item.target) ?? item.target, note: blockPageSlug(item.target) && !ownPages ? undefined : t('menu.missingTarget') });
    }
    return (
      <Select value={item.target || undefined} onOpenChange={(open) => { if (open && item.type === 'page') setPagesWanted(true); }}
        onValueChange={(target) => patchItem(path, item.type === 'page' ? choosePage(item, target) : { target })}>
        <SelectTrigger id={id} aria-invalid={!item.target}>
          <SelectValue placeholder={t('menu.chooseTarget')} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}{o.note ? ` (${o.note})` : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  };

  const renderItem = (item: NavItem, path: Path, siblings: number) => {
    const idx = path[path.length - 1];
    const id = `menu-${path.join('-')}`;
    const campaignsOff = item.type === 'campaign' && enabled.campaigns === false;
    return (
      <div className="rounded-lg border border-border p-3 space-y-3 bg-card" data-testid={id}>
        <div className="flex items-center gap-2">
          {path.length === 2 && <CornerDownRight className="w-4 h-4 text-muted-foreground" aria-hidden="true" />}
          <span className="font-medium text-sm flex-1 truncate">
            {item.label[defaultLanguage] || builtinLabel(item, defaultLanguage) || fallbackLabel(item.label, defaultLanguage) || item.target || t('menu.untitled')}
          </span>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={idx === 0}
            aria-label={t('menu.moveUp')} onClick={() => move(path, -1)}><ArrowUp className="w-4 h-4" /></Button>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={idx === siblings - 1}
            aria-label={t('menu.moveDown')} onClick={() => move(path, 1)}><ArrowDown className="w-4 h-4" /></Button>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-destructive"
            aria-label={t('menu.remove')} onClick={() => remove(path)}><Trash2 className="w-4 h-4" /></Button>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-type`} className="text-xs">{t('menu.type')}</Label>
            <Select value={item.type} onValueChange={(v) => {
              const type = v as NavItemType;
              patchItem(path, { type, ...choosePage(item, defaultTarget(type)) });
            }}>
              <SelectTrigger id={`${id}-type`}><SelectValue /></SelectTrigger>
              <SelectContent>
                {NAV_ITEM_TYPES.map((ty) => <SelectItem key={ty} value={ty}>{t(`menu.types.${ty}`)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-target`} className="text-xs">{t('menu.target')}</Label>
            {renderTarget(item, path, `${id}-target`)}
          </div>
          {pageLanguages(enabledLanguages, Object.keys(item.label).filter((lang) => item.label[lang])).map((lang) => (
            <div key={lang} className="space-y-1.5">
              <Label htmlFor={`${id}-label-${lang}`} className="text-xs">{t('menu.labelIn', { language: languageName(lang) })}</Label>
              <Input id={`${id}-label-${lang}`} lang={lang} value={item.label[lang] ?? ''} maxLength={MAX_LABEL_LENGTH}
                placeholder={builtinLabel(item, lang) || fallbackLabel(item.label, lang)}
                onChange={(e) => patchItem(path, { label: { ...item.label, [lang]: e.target.value } })} />
            </div>
          ))}
        </div>
        {campaignsOff && <p className="text-xs text-amber-800">{t('menu.moduleOffHint')}</p>}
        {isHiddenPage(item) && <p className="text-xs text-amber-800">{t('menu.pageHiddenHint')}</p>}
        {item.type === 'module' && enabled[item.target as ModuleId] === false && (
          <p className="text-xs text-amber-800">{t('menu.moduleOffHint')}</p>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-3xl space-y-4">
      <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4">
        <div>
          <h3 className="font-semibold text-foreground mb-0.5">{t('menu.headerNavTitle')}</h3>
          <p className="text-sm text-muted-foreground">{t('menu.headerNavDesc')}</p>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label id="menu-header-layout">{t('design.headerLayout')}</Label>
            <SegRadio labelledBy="menu-header-layout" value={headerNav.layout} options={translatedOpts(t, HEADER_LAYOUTS, 'design.headerLayouts')}
              onChange={(v) => setHeaderNav((n) => ({ ...n, layout: v }))} />
          </div>
          <div className="space-y-1.5">
            <Label id="menu-header-link-style">{t('design.headerLinkStyle')}</Label>
            <SegRadio labelledBy="menu-header-link-style" value={headerNav.linkStyle} options={translatedOpts(t, HEADER_LINK_STYLES, 'design.headerLinkStyles')}
              onChange={(v) => setHeaderNav((n) => ({ ...n, linkStyle: v }))} />
          </div>
        </div>
      </div>

      <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4">
        <div>
          <h3 className="font-semibold text-foreground mb-0.5">{t('menu.title')}</h3>
          <p className="text-sm text-muted-foreground">{t('menu.intro')}</p>
        </div>

        {form.items.length === 0 && <p className="text-sm text-muted-foreground italic">{t('menu.empty')}</p>}

        <ol className="space-y-3">
          {form.items.map((item, i) => (
            <li key={i} className="space-y-2">
              {renderItem(item, [i], form.items.length)}
              {(item.children?.length ?? 0) > 0 && (
                <p className="pl-6 text-xs text-muted-foreground">{t('menu.parentHint')}</p>
              )}
              {(item.children?.length ?? 0) > 0 && (
                <ol className="pl-6 space-y-2">
                  {item.children!.map((c, j) => (
                    <li key={j}>{renderItem(c, [i, j], item.children!.length)}</li>
                  ))}
                </ol>
              )}
              <div className="pl-6">
                <Button type="button" size="sm" variant="ghost" className="h-7 text-xs"
                  disabled={(item.children?.length ?? 0) >= MAX_CHILD_ITEMS} onClick={() => addChild(i)}>
                  <Plus className="w-3 h-3 mr-1" /> {t('menu.addChild')}
                </Button>
              </div>
            </li>
          ))}
        </ol>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={form.items.length >= MAX_TOP_ITEMS} onClick={addTop}>
            <Plus className="w-4 h-4 mr-1" /> {t('menu.add')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setForm(DEFAULT_NAVIGATION)}>
            <RotateCcw className="w-4 h-4 mr-1" /> {t('menu.reset')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t('menu.fixedHint')}</p>
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={handleSave} disabled={!isLoaded || !tokensLoaded || !dirty || !allValid || saving}>
          {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            : justSaved ? <Check className="w-4 h-4 mr-2" /> : null}
          {justSaved ? t('menu.saved') : t('menu.save')}
        </Button>
        {!allValid && <span className="text-xs text-destructive">{t('menu.fixErrors')}</span>}
      </div>

      <MenuButtonSettings settings={adminSettings} />
    </div>
  );
}
