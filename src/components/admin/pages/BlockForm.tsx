import { useEffect, useState, type ReactNode } from 'react';
import { useForm, Controller, useFieldArray, useWatch, type Control, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, ImageIcon, ArrowUp, ArrowDown, RotateCcw } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { RichTextEditor } from '@/components/RichTextEditor';
import { MediaLibrary } from '@/components/MediaLibrary';
import { LinkField } from '@/components/admin/links/LinkField';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FEATURE_ICONS } from '@/lib/featureIcons';
import { conditionsOf, GALLERY_MAX, isHttpUrl, OVERLAY_TEXT_MAX, QUOTES_MAX, type FieldDef } from '@/lib/blocks/defs';
import { sanitizeHref } from '@/lib/navigation';
import type { Block } from '@/lib/blocks/parse';
import {
  SECTION_ALIGNS, SECTION_BACKGROUNDS, SECTION_EDGES, SECTION_SPACES, SECTION_WIDTHS,
  type SectionStyle, type SectionVariant,
} from '@/lib/blocks/sectionStyle';
import { STANDARD, blockDefaultKey, blockDefaultOf, sectionDefaultsOf } from '@/lib/blocks/blockDefaults';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { BLOCK_REGISTRY } from '@/components/blocks/registry';

type Values = Record<string, unknown>;

/** Error message for a field: our own refine codes, otherwise "too long". */
function useFieldError(errors: FieldErrors<Values>, name: string): string | undefined {
  const { t } = useTranslation('admin');
  const msg = (errors[name] as { message?: string } | undefined)?.message;
  if (!msg) return undefined;
  if (msg === 'url' || msg === 'href') return t(`pages.errors.${msg}`);
  return t('pages.errors.invalid');
}

function FieldShell({ id, label, help, error, children }: { id: string; label: string; help?: string; error?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {help && !error && <p className="text-xs text-muted-foreground">{help}</p>}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  );
}

function ImageField({ id, value, onChange, error, label }: { id: string; value: string; onChange: (v: string) => void; error?: string; label: string }) {
  const { t } = useTranslation('admin');
  const [open, setOpen] = useState(false);
  return (
    <FieldShell id={id} label={label} error={error}>
      <div className="flex gap-2">
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…" />
        <Button type="button" variant="outline" onClick={() => setOpen(true)} title={t('common.pickFromMedia')}>
          <ImageIcon className="w-4 h-4" />
          <span className="sr-only">{t('common.pickFromMedia')}</span>
        </Button>
      </div>
      {/^https?:\/\//i.test(value) && <img src={value} alt="" className="mt-2 h-24 rounded border border-border object-cover" />}
      <MediaLibrary open={open} onClose={() => setOpen(false)} onSelect={(url) => { onChange(url); setOpen(false); }} />
    </FieldShell>
  );
}

function FaqItemsField({ control, blockId }: { control: Control<Values>; blockId: string }) {
  const { t } = useTranslation('admin');
  const { fields, append, remove } = useFieldArray({ control, name: 'items' as never });
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{t('pages.fields.items')}</legend>
      {fields.map((f, i) => (
        <div key={f.id} className="border border-border rounded-lg p-3 space-y-2">
          <Controller
            control={control}
            name={`items.${i}.question` as never}
            render={({ field }) => (
              <FieldShell id={`${blockId}-q${i}`} label={t('pages.fields.question', { n: i + 1 })}>
                <Input id={`${blockId}-q${i}`} {...field} value={(field.value as string) ?? ''} />
              </FieldShell>
            )}
          />
          <Controller
            control={control}
            name={`items.${i}.answer` as never}
            render={({ field }) => (
              <FieldShell id={`${blockId}-a${i}`} label={t('pages.fields.answer')}>
                <Textarea id={`${blockId}-a${i}`} rows={3} {...field} value={(field.value as string) ?? ''} />
              </FieldShell>
            )}
          />
          <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => remove(i)}>
            <Trash2 className="w-4 h-4 mr-1" /> {t('pages.fields.removeQuestion')}
          </Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => append({ question: '', answer: '' } as never)}>
        <Plus className="w-4 h-4 mr-1" /> {t('pages.fields.addQuestion')}
      </Button>
    </fieldset>
  );
}

function FeatureItemsField({ control, blockId }: { control: Control<Values>; blockId: string }) {
  const { t } = useTranslation('admin');
  const { fields, append, remove, move } = useFieldArray({ control, name: 'items' as never });
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{t('pages.fields.featureItems')}</legend>
      {fields.map((f, i) => (
        <div key={f.id} className="border border-border rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">{t('pages.fields.featureN', { n: i + 1 })}</span>
            <div className="flex">
              <Button type="button" variant="ghost" size="sm" disabled={i === 0} onClick={() => move(i, i - 1)} title={t('menu.moveUp')}>
                <ArrowUp className="w-4 h-4" /><span className="sr-only">{t('menu.moveUp')}</span>
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)} title={t('menu.moveDown')}>
                <ArrowDown className="w-4 h-4" /><span className="sr-only">{t('menu.moveDown')}</span>
              </Button>
              <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => remove(i)} title={t('pages.fields.removeFeature')}>
                <Trash2 className="w-4 h-4" /><span className="sr-only">{t('pages.fields.removeFeature')}</span>
              </Button>
            </div>
          </div>
          <Controller
            control={control}
            name={`items.${i}.icon` as never}
            render={({ field }) => {
              const Current = FEATURE_ICONS[field.value as string]?.icon;
              return (
                <FieldShell id={`${blockId}-icon${i}`} label={t('pages.fields.icon')}>
                  <Select value={(field.value as string) || 'CheckCircle'} onValueChange={field.onChange}>
                    <SelectTrigger id={`${blockId}-icon${i}`}>
                      <span className="flex items-center gap-2">{Current && <Current className="w-4 h-4" aria-hidden="true" />}<SelectValue /></span>
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(FEATURE_ICONS).map(([key, { icon: Icon }]) => (
                        <SelectItem key={key} value={key}>
                          <span className="flex items-center gap-2"><Icon className="w-4 h-4" aria-hidden="true" />{t(`featureIcons.${key}`, { defaultValue: key })}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldShell>
              );
            }}
          />
          <Controller
            control={control}
            name={`items.${i}.title` as never}
            render={({ field }) => (
              <FieldShell id={`${blockId}-ft${i}`} label={t('pages.fields.title')}>
                <Input id={`${blockId}-ft${i}`} {...field} value={(field.value as string) ?? ''} />
              </FieldShell>
            )}
          />
          <Controller
            control={control}
            name={`items.${i}.text` as never}
            render={({ field }) => (
              <FieldShell id={`${blockId}-fx${i}`} label={t('pages.fields.text')}>
                <Textarea id={`${blockId}-fx${i}`} rows={2} {...field} value={(field.value as string) ?? ''} />
              </FieldShell>
            )}
          />
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" disabled={fields.length >= 12}
        onClick={() => append({ icon: 'CheckCircle', title: '', text: '' } as never)}>
        <Plus className="w-4 h-4 mr-1" /> {t('pages.fields.addFeature')}
      </Button>
    </fieldset>
  );
}

type ItemText = { name: string; label: string; help?: string; multiline?: boolean; max: number };

/** A list of images (gallery) or quotes: move, remove and the item's fields. */
function ImageItemsField({ control, blockId, name, max, empty, texts, withImage, imageNote, link, labels }: {
  control: Control<Values>; blockId: string; name: string; max: number; empty: Values;
  /** Fields above the image. The alt text always follows the image. */
  texts: ItemText[]; withImage: boolean; imageNote?: string;
  /** The image can have a text on top of it and a link (the fields `overlayText` and `href`). */
  link?: boolean;
  labels: { legend: string; item: (n: number) => string; add: string; remove: string; image: string };
}) {
  const { t } = useTranslation('admin');
  const { fields, append, remove, move } = useFieldArray({ control, name: name as never });
  const id = (i: number, field: string) => `${blockId}-${name}${i}-${field}`;
  const textField = (i: number, def: ItemText) => (
    <Controller
      key={def.name} control={control} name={`${name}.${i}.${def.name}` as never}
      render={({ field }) => {
        const common = { id: id(i, def.name), maxLength: def.max, ...field, value: (field.value as string) ?? '' };
        return (
          <FieldShell id={id(i, def.name)} label={def.label} help={def.help}>
            {def.multiline ? <Textarea rows={3} {...common} /> : <Input {...common} aria-required={def.name === 'alt' || undefined} />}
          </FieldShell>
        );
      }}
    />
  );
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{labels.legend}</legend>
      {withImage && imageNote && <p className="text-xs text-muted-foreground">{imageNote}</p>}
      {fields.map((f, i) => (
        <div key={f.id} className="border border-border rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">{labels.item(i + 1)}</span>
            <div className="flex">
              <Button type="button" variant="ghost" size="sm" disabled={i === 0} onClick={() => move(i, i - 1)} title={t('menu.moveUp')}>
                <ArrowUp className="w-4 h-4" /><span className="sr-only">{t('menu.moveUp')}</span>
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)} title={t('menu.moveDown')}>
                <ArrowDown className="w-4 h-4" /><span className="sr-only">{t('menu.moveDown')}</span>
              </Button>
              <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => remove(i)} title={labels.remove}>
                <Trash2 className="w-4 h-4" /><span className="sr-only">{labels.remove}</span>
              </Button>
            </div>
          </div>
          {texts.map((def) => textField(i, def))}
          {withImage && (
            <Controller
              control={control} name={`${name}.${i}.image` as never}
              render={({ field }) => {
                const value = (field.value as string) ?? '';
                return (
                  <ImageField id={id(i, 'image')} label={labels.image} value={value} onChange={field.onChange}
                    error={value.trim() && !isHttpUrl(value) ? t('pages.errors.url') : undefined} />
                );
              }}
            />
          )}
          {withImage && textField(i, { name: 'alt', label: t('pages.fields.alt'), help: t('pages.fields.altHelp'), max: 300 })}
          {link && textField(i, { name: 'overlayText', label: t('pages.fields.overlayText'), help: t('pages.fields.overlayTextHelp', { max: OVERLAY_TEXT_MAX }), max: OVERLAY_TEXT_MAX })}
          {link && (
            <Controller
              control={control} name={`${name}.${i}.href` as never}
              render={({ field }) => {
                const value = (field.value as string) ?? '';
                const error = value.trim() && !sanitizeHref(value) ? t('pages.errors.href') : undefined;
                return (
                  <FieldShell id={id(i, 'href')} label={t('pages.fields.imageHref')} help={t('pages.fields.imageHrefHelp')} error={error}>
                    <LinkField id={id(i, 'href')} label={t('pages.fields.imageHref')} value={value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!error} />
                  </FieldShell>
                );
              }}
            />
          )}
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" disabled={fields.length >= max} onClick={() => append(empty as never)}>
        <Plus className="w-4 h-4 mr-1" /> {labels.add}
      </Button>
    </fieldset>
  );
}

function GalleryImagesField({ control, blockId }: { control: Control<Values>; blockId: string }) {
  const { t } = useTranslation('admin');
  return (
    <ImageItemsField
      control={control} blockId={blockId} name="images" max={GALLERY_MAX} empty={{ image: '', alt: '', overlayText: '', href: '' }} texts={[]} withImage link
      labels={{
        legend: t('pages.fields.images'), item: (n) => t('pages.fields.imageN', { n }), add: t('pages.fields.addImage'),
        remove: t('pages.fields.removeImage'), image: t('pages.fields.image'),
      }}
    />
  );
}

function QuoteItemsField({ control, blockId }: { control: Control<Values>; blockId: string }) {
  const { t } = useTranslation('admin');
  const layout = useWatch({ control, name: 'layout' });
  return (
    <ImageItemsField
      control={control} blockId={blockId} name="items" max={QUOTES_MAX}
      empty={{ text: '', name: '', role: '', image: '', alt: '' }}
      texts={[
        { name: 'text', label: t('pages.fields.quoteText'), multiline: true, max: 1000 },
        { name: 'name', label: t('pages.fields.quoteName'), max: 120 },
        { name: 'role', label: t('pages.fields.quoteRole'), max: 120 },
      ]}
      withImage={layout === 'photo'} imageNote={t('pages.fields.quotePhotoConsent')}
      labels={{
        legend: t('pages.fields.quoteItems'), item: (n) => t('pages.fields.quoteN', { n }), add: t('pages.fields.addQuote'),
        remove: t('pages.fields.removeQuote'), image: t('pages.fields.quotePhoto'),
      }}
    />
  );
}

function Field({ field: def, control, errors, blockId, blockType, revision, hint }: { field: FieldDef; control: Control<Values>; errors: FieldErrors<Values>; blockId: string; blockType: string; revision: number; hint?: string }) {
  const { t } = useTranslation('admin');
  const error = useFieldError(errors, def.name);
  const { tokens } = useDesignTokens();
  const standardLabel = useStandardLabel();
  const defaultKey = blockDefaultKey(blockType, def.name);
  const id = `${blockId}-${def.name}`;
  const label = blockType === 'video' && def.name === 'title' ? t('pages.fields.videoTitle')
    : blockType === 'campaignHero' ? t(`pages.fields.campaign_${def.name}`)
    : blockType === 'hero' && def.name === 'image' ? t('pages.fields.heroImage')
    : t(`pages.fields.${def.name}`);

  if (def.kind === 'faqItems') return <FaqItemsField control={control} blockId={blockId} />;
  if (def.kind === 'featureItems') return <FeatureItemsField control={control} blockId={blockId} />;
  if (def.kind === 'imageItems') return <GalleryImagesField control={control} blockId={blockId} />;
  if (def.kind === 'quoteItems') return <QuoteItemsField control={control} blockId={blockId} />;

  return (
    <Controller
      control={control}
      name={def.name}
      render={({ field }) => {
        const value = (field.value as string) ?? '';
        switch (def.kind) {
          case 'textarea':
            return <FieldShell id={id} label={label} help={hint} error={error}><Textarea id={id} rows={3} {...field} value={value} /></FieldShell>;
          case 'richtext':
            return (
              <div className="space-y-1.5">
                <Label id={`${id}-label`}>{label}</Label>
                {/* New after undo/redo: its own undo history belongs to the text that was there before. */}
                <RichTextEditor labelledBy={`${id}-label`} key={revision} content={value} onChange={field.onChange} />
              </div>
            );
          case 'image':
            return <ImageField id={id} label={label} value={value} onChange={field.onChange} error={error} />;
          case 'href':
            return (
              <FieldShell id={id} label={label} help={hint ?? t('pages.fields.hrefHelp')} error={error}>
                <LinkField id={id} label={label} value={value} onChange={field.onChange} onBlur={field.onBlur} invalid={!!error} />
              </FieldShell>
            );
          case 'choice':
            return (
              <div className="space-y-1.5">
                <Label id={`${id}-label`}>{label}{defaultKey && value !== STANDARD && <AdjustedMark />}</Label>
                <ToggleGroup
                  type="single" variant="outline" size="sm" className="justify-start flex-wrap"
                  aria-labelledby={`${id}-label`}
                  value={value}
                  onValueChange={(v) => { if (v) field.onChange(v); }}
                >
                  {def.options!.map((o) => (
                    <ToggleGroupItem key={o} value={o}>
                      {defaultKey && o === STANDARD
                        ? standardLabel(t(`pages.options.${def.name}.${blockDefaultOf(defaultKey, tokens)}`))
                        : t(`pages.options.${def.name}.${o}`, { defaultValue: o })}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            );
          default: {
            const help = hint ?? (def.kind === 'url' ? t('pages.fields.videoHelp')
              : def.name === 'linkLabel' ? t('pages.fields.linkLabelHelp')
              : def.name === 'alt' ? t('pages.fields.altHelp') : undefined);
            return (
              <FieldShell id={id} label={label} help={help} error={error}>
                <Input id={id} {...field} value={value} aria-required={def.name === 'alt' || undefined} />
              </FieldShell>
            );
          }
        }
      }}
    />
  );
}

/**
 * Form for a block, built from the registry's field list (react-hook-form +
 * zodResolver with the block's schema). Remounted per block (`key={block.id}`)
 * and passes every change upwards.
 */
export function BlockForm({ block, onChange, revision = 0, hints }: {
  block: Block;
  onChange: (props: Values) => void;
  /** Changed by the editor when the block was changed from outside (undo/redo): the form reads it again. */
  revision?: number;
  /** Help text per field computed by the editor (e.g. the campaign's current title for the campaign hero). */
  hints?: Record<string, string>;
}) {
  const def = BLOCK_REGISTRY[block.type];
  const form = useForm<Values>({
    defaultValues: block.props,
    resolver: zodResolver(def.schema),
    mode: 'onChange',
  });

  useEffect(() => {
    void form.trigger();
    const sub = form.watch(() => onChange(structuredClone(form.getValues())));
    return () => sub.unsubscribe();
  }, [form, onChange]);

  // Reset instead of a remount, so that the keyboard focus stays where it is.
  const [shownRevision, setShownRevision] = useState(revision);
  useEffect(() => {
    if (revision === shownRevision) return;
    form.reset(structuredClone(block.props));
    void form.trigger();
    setShownRevision(revision);
  }, [form, block.props, revision, shownRevision]);

  // Fields that only apply to certain choices (e.g. image only for an image background).
  const watched = useWatch({ control: form.control }) as Values;
  const visible = def.fields.filter((f) => conditionsOf(def, f.name).every((c) => c.values.includes(String(watched[c.field] ?? ''))));

  if (def.fields.length === 0) return <BlockFormNote type={block.type} />;

  return (
    <div className="space-y-4">
      {(def.module || def.campaignOnly || def.note) && <BlockFormNote type={block.type} />}
      {visible.map((f) => (
        <Field key={f.name} field={f} control={form.control} errors={form.formState.errors} blockId={block.id} blockType={block.type} revision={shownRevision} hint={hints?.[f.name]} />
      ))}
    </div>
  );
}

/** Explanation for blocks without fields or with data from a module. */
function BlockFormNote({ type }: { type: string }) {
  const { t } = useTranslation('admin');
  return <p className="text-xs text-muted-foreground">{t(`pages.blockHelp.${type}`)}</p>;
}

const SECTION_FIELDS: { key: keyof SectionStyle; options: readonly string[]; optionKey: string }[] = [
  { key: 'background', options: SECTION_BACKGROUNDS, optionKey: 'background' },
  { key: 'width', options: SECTION_WIDTHS, optionKey: 'width' },
  { key: 'spaceTop', options: SECTION_SPACES, optionKey: 'space' },
  { key: 'spaceBottom', options: SECTION_SPACES, optionKey: 'space' },
  { key: 'align', options: SECTION_ALIGNS, optionKey: 'align' },
  { key: 'edge', options: SECTION_EDGES, optionKey: 'edge' },
];

/** "Standard (Dark)": what the central default is right now, so that its effect shows without leaving the page. */
function useStandardLabel() {
  const { t } = useTranslation('admin');
  return (current: string) => t('pages.section.standardNow', { value: current });
}

/** Marks a property that the block adjusts itself, i.e. that no longer follows the Design tab. */
function AdjustedMark() {
  const { t } = useTranslation('admin');
  return <span className="ml-2 text-xs font-normal text-accent">● {t('pages.section.adjusted')}</span>;
}

/**
 * The shared section style. "Standard" comes first and is chosen when the block stores nothing
 * for the property; it follows the Design tab. Other choices are names that point to the theme.
 */
export function SectionStyleControls({ value, onChange, blockId }: { value: SectionVariant | undefined; onChange: (v: SectionVariant | undefined) => void; blockId: string }) {
  const { t } = useTranslation('admin');
  const { tokens } = useDesignTokens();
  const standardLabel = useStandardLabel();
  const defaults = sectionDefaultsOf(tokens);
  const change = (key: keyof SectionStyle, v: string) => {
    const next: Record<string, string> = { ...value };
    if (v === STANDARD) delete next[key]; else next[key] = v;
    onChange(Object.keys(next).length ? next as SectionVariant : undefined);
  };
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{t('pages.section.help')}</p>
      {SECTION_FIELDS.map(({ key, options, optionKey }) => (
        <div key={key} className="space-y-1.5">
          <Label id={`${blockId}-sec-${key}`}>{t(`pages.section.${key}`)}{value?.[key] !== undefined && <AdjustedMark />}</Label>
          <ToggleGroup
            type="single" variant="outline" size="sm" className="justify-start flex-wrap"
            aria-labelledby={`${blockId}-sec-${key}`}
            value={value?.[key] ?? STANDARD}
            onValueChange={(v) => { if (v) change(key, v); }}
          >
            <ToggleGroupItem value={STANDARD}>{standardLabel(t(`pages.section.options.${optionKey}.${defaults[key]}`))}</ToggleGroupItem>
            {options.map((o) => (
              <ToggleGroupItem key={o} value={o}>{t(`pages.section.options.${optionKey}.${o}`)}</ToggleGroupItem>
            ))}
          </ToggleGroup>
          {key === 'edge' && <p className="text-xs text-muted-foreground">{t('pages.section.edgeHelp')}</p>}
        </div>
      ))}
      {value && (
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange(undefined)}>
          <RotateCcw className="w-4 h-4 mr-1" /> {t('pages.section.reset')}
        </Button>
      )}
    </div>
  );
}
