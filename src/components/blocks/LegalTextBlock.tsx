import { useContext } from 'react';
import { PrivacyTemplateBody } from '@/components/PrivacyPolicyContent';
import { TermsTemplateBody } from '@/components/TermsTemplateBody';
import { AccessibilityTemplateBody } from '@/components/AccessibilityTemplateBody';
import type { LEGAL_DOCUMENTS } from '@/lib/blocks/defs';
import { BlockPageContext } from './context';
import type { BlockRenderProps } from './blocks';

export type LegalTextProps = { document: (typeof LEGAL_DOCUMENTS)[number] };

/**
 * One of the neutral legal templates (privacy policy, terms, accessibility statement), built from
 * the site settings every time the page is shown, as on the built-in page. Unlike a text block it
 * follows later changes: turning on payments or an integration updates the privacy policy by
 * itself. Admin can put own text before and after it; to write the whole text by hand, remove
 * the block.
 */
export function LegalTextBlock({ props }: BlockRenderProps<LegalTextProps>) {
  const { lang } = useContext(BlockPageContext);
  if (props.document === 'terms') return <TermsTemplateBody lang={lang} />;
  if (props.document === 'accessibility') return <AccessibilityTemplateBody lang={lang} />;
  return <PrivacyTemplateBody lang={lang} />;
}
