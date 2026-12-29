import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { FontId } from '@/lib/designTokens';
import { FONT_DEFS, loadFont } from '@/lib/fonts';

export type PresetPickerItem = {
  id: string;
  label: string;
  description: string;
  /** Colour dots showing the preset's palette. */
  swatches: string[];
  /** Small label next to the name, e.g. "Custom" for custom presets. */
  badge?: string;
  /** The preset's heading and body fonts: the name is shown in the heading font, the description in the body font. */
  fonts?: { heading: FontId; body: FontId };
};

const fontStack = (id: FontId | undefined) => (id ? FONT_DEFS[id]?.stack : undefined);

/**
 * Collapsible preset picker (closed by default). The heading shows which preset
 * applies, or "Custom" when `activeId` is missing. The whole box is a button (aria-pressed).
 * Reused by custom presets.
 */
export function PresetPicker({
  items, activeId, currentLabel, statusText, onSelect, defaultOpen = false,
}: {
  items: PresetPickerItem[];
  activeId: string | undefined;
  /** Name of the active preset; omitted ⇒ "Custom". */
  currentLabel: string | undefined;
  statusText?: string;
  onSelect: (id: string) => void;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation('admin');
  const [open, setOpen] = useState(defaultOpen);

  // Load the presets' fonts only once the list is shown; loadFont is cached by the
  // bundler's dynamic import, so opening again fetches nothing new.
  const fontKey = items.flatMap((p) => (p.fonts ? [p.fonts.heading, p.fonts.body] : [])).join(',');
  useEffect(() => {
    if (!open || !fontKey) return;
    for (const id of new Set(fontKey.split(','))) void loadFont(id as FontId);
  }, [open, fontKey]);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="bg-card border border-border rounded-xl card-shadow">
      <CollapsibleTrigger
        className="group w-full flex items-center justify-between gap-3 p-5 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span>
          <span className="block font-semibold text-foreground">
            {t('design.presetsHeading', { name: currentLabel ?? t('design.presetCustomShort') })}
          </span>
          <span className="block text-sm text-muted-foreground mt-0.5">{t('design.presetsDesc')}</span>
        </span>
        <ChevronDown className="w-4 h-4 shrink-0 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-5 pb-5 space-y-3">
        {statusText && <p className="text-sm" role="status">{statusText}</p>}
        <div className="grid sm:grid-cols-2 gap-3">
          {items.map((p) => {
            const active = activeId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(p.id)}
                className={`rounded-lg border p-3 flex flex-col gap-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active ? 'border-primary ring-2 ring-primary bg-primary/5' : 'border-border'
                }`}
              >
                <span className="flex items-center gap-2 w-full">
                  <span className="flex gap-1">
                    {p.swatches.map((c, i) => (
                      <span key={i} className="w-4 h-4 rounded-full border border-border" style={{ background: c }} />
                    ))}
                  </span>
                  <span className="font-medium text-base leading-tight" style={{ fontFamily: fontStack(p.fonts?.heading) }}>{p.label}</span>
                  {p.badge && (
                    <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{p.badge}</span>
                  )}
                  {active && (
                    <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-primary text-primary-foreground px-2 py-0.5 text-[11px] font-semibold">
                      <Check className="w-3 h-3" aria-hidden="true" /> {t('design.presetSelected')}
                    </span>
                  )}
                </span>
                <span className="text-sm text-muted-foreground" style={{ fontFamily: fontStack(p.fonts?.body) }}>{p.description}</span>
                {p.fonts && FONT_DEFS[p.fonts.heading] && FONT_DEFS[p.fonts.body] && (
                  <span className="text-[11px] text-muted-foreground">
                    {FONT_DEFS[p.fonts.heading].label === FONT_DEFS[p.fonts.body].label
                      ? FONT_DEFS[p.fonts.heading].label
                      : `${FONT_DEFS[p.fonts.heading].label} / ${FONT_DEFS[p.fonts.body].label}`}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
