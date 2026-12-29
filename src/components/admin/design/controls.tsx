import React, { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { FONT_DEFS, FONT_KINDS, FONT_LIST, FONT_PAIRS, fontsByKind, loadFont } from '@/lib/fonts';
import type { FontId } from '@/lib/designTokens';
import { useTranslation } from 'react-i18next';


/** Reusable section frame. */
export function Section({ title, titleId, desc, children }: { title: string; titleId?: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-5 space-y-4">
      <div>
        <h3 id={titleId} className="font-semibold text-foreground">{title}</h3>
        {desc && <p className="text-sm text-muted-foreground mt-0.5">{desc}</p>}
      </div>
      {children}
    </div>
  );
}

/** Colour field with optional Auto toggle. */
export function ColorField({
  label, value, onChange, optional, seed,
}: {
  label: string;
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  optional?: boolean;
  seed: string;
}) {
  const { t } = useTranslation('admin');
  const enabled = value !== undefined;
  const labelId = useId();
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label id={labelId}>{label}</Label>
        {optional && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{enabled ? t('design.colorCustom') : t('design.colorAuto')}</span>
            <Switch aria-label={`${label}: ${t('design.colorCustom')}`} checked={enabled} onCheckedChange={(on) => onChange(on ? seed : undefined)} />
          </div>
        )}
      </div>
      {enabled && (
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-labelledby={labelId}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="w-10 h-10 rounded-lg border border-input cursor-pointer p-0.5 bg-card shrink-0"
          />
          <Input
            aria-label={`${label}: ${t('design.colorCode')}`}
            value={value}
            onChange={(e) => { const v = e.target.value; onChange(v.startsWith('#') ? v : `#${v}`); }}
            className="font-mono" maxLength={7} placeholder={seed}
          />
        </div>
      )}
    </div>
  );
}

/** Font picker grouped by category. The options are shown in their own font and loaded only when the list opens. */
export function FontSelect({ id, value, onChange }: { id: string; value: FontId; onChange: (v: FontId) => void }) {
  const { t } = useTranslation('admin');
  return (
    <Select
      value={value}
      onOpenChange={(open) => { if (open) FONT_LIST.forEach((f) => { void loadFont(f.id); }); }}
      onValueChange={(v) => { void loadFont(v as FontId); onChange(v as FontId); }}
    >
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        {FONT_KINDS.map((kind) => (
          <SelectGroup key={kind}>
            <SelectLabel>{t(`design.fontKinds.${kind}`)}</SelectLabel>
            {fontsByKind(kind).map((f) => (
              <SelectItem key={f.id} value={f.id} style={{ fontFamily: f.stack }}>{f.label}</SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Ready-made font pairs: one click sets both heading and body font. */
export function FontPairPicker({ heading, body, onPick }: {
  heading: FontId; body: FontId; onPick: (heading: FontId, body: FontId) => void;
}) {
  const { t } = useTranslation('admin');
  return (
    <div className="space-y-1.5">
      <Label id="font-pairs-label">{t('design.fontPairsTitle')}</Label>
      <div role="group" aria-labelledby="font-pairs-label" className="flex flex-wrap gap-2">
        {FONT_PAIRS.map((p) => {
          const active = p.heading === heading && p.body === body;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={active}
              onMouseEnter={() => { void loadFont(p.heading); void loadFont(p.body); }}
              onFocus={() => { void loadFont(p.heading); void loadFont(p.body); }}
              onClick={() => onPick(p.heading, p.body)}
              className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-muted ${active ? 'border-primary bg-muted' : 'border-border'}`}
            >
              <span className="block text-base leading-tight" style={{ fontFamily: FONT_DEFS[p.heading].stack }}>
                {t(`design.fontPairs.${p.id}`)}
              </span>
              <span className="block text-xs text-muted-foreground" style={{ fontFamily: FONT_DEFS[p.body].stack }}>
                {FONT_DEFS[p.heading].label} + {FONT_DEFS[p.body].label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Small segmented radio (button row). */
export function SegRadio<T extends string>({
  value, onChange, options, labelledBy,
}: {
  value: T; onChange: (v: T) => void; options: Array<{ v: T; label: string }>;
  /** The id of the visible label or heading that names the choice. */
  labelledBy: string;
}) {
  return (
    <RadioGroup aria-labelledby={labelledBy} value={value} onValueChange={(v) => onChange(v as T)} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <label
          key={o.v}
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 ${
            value === o.v ? 'border-accent text-accent bg-accent/5' : 'border-border text-muted-foreground hover:text-foreground'
          }`}
        >
          <RadioGroupItem value={o.v} className="sr-only" />
          {o.label}
        </label>
      ))}
    </RadioGroup>
  );
}
