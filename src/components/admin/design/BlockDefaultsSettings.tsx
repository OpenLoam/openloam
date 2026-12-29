import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import {
  BLOCK_DEFAULT_FIELDS, BLOCK_DEFAULT_KEYS, SECTION_KEYS, SECTION_OPTIONS, blockDefaultOf, sectionDefaultsOf,
  type BlockDefaultKey, type ThemeBlockDefaults,
} from '@/lib/blocks/blockDefaults';
import type { SectionStyle } from '@/lib/blocks/sectionStyle';
import { SegRadio } from './controls';

/**
 * Admin → Design → Theme: what "Standard" means for sections and blocks. Blocks that
 * have not been adjusted in the page editor follow these choices.
 */
export function BlockDefaultsSettings({ tokens, onChange }: {
  tokens: ThemeBlockDefaults;
  onChange: (next: ThemeBlockDefaults) => void;
}) {
  const { t } = useTranslation('admin');
  const section = sectionDefaultsOf(tokens);
  const optionKey = (k: keyof SectionStyle) => (k === 'spaceTop' || k === 'spaceBottom' ? 'space' : k);
  const onDark = section.background === 'primary' || section.background === 'dark';

  return (
    <div className="space-y-5">
      <div className="grid sm:grid-cols-2 gap-4">
        {SECTION_KEYS.map((k) => (
          <div key={k} className="space-y-1.5">
            <Label id={`design-section-${k}`}>{t(`pages.section.${k}`)}</Label>
            <SegRadio
              labelledBy={`design-section-${k}`}
              value={section[k] as string}
              options={(SECTION_OPTIONS[k] as readonly string[]).map((id) => ({ v: id, label: t(`pages.section.options.${optionKey(k)}.${id}`) }))}
              onChange={(v) => onChange({ ...tokens, sectionDefaults: { ...tokens.sectionDefaults, [k]: v } })}
            />
          </div>
        ))}
      </div>
      {onDark && <p className="text-xs text-muted-foreground">{t('design.blockDefaults.darkHint')}</p>}
      <div className="grid sm:grid-cols-2 gap-4 border-t border-border pt-4">
        {BLOCK_DEFAULT_KEYS.map((k: BlockDefaultKey) => (
          <div key={k} className="space-y-1.5">
            <Label id={`design-block-${k}`}>{t(`design.blockDefaults.${k}`)}</Label>
            <SegRadio
              labelledBy={`design-block-${k}`}
              value={blockDefaultOf(k, tokens)}
              options={BLOCK_DEFAULT_FIELDS[k].options.map((id) => ({ v: id as string, label: t(`pages.options.${BLOCK_DEFAULT_FIELDS[k].field}.${id}`) }))}
              onChange={(v) => onChange({ ...tokens, blockDefaults: { ...tokens.blockDefaults, [k]: v } })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
