import { createContext, type ReactNode } from 'react';
import type { AppLanguage } from '@/lib/languages';

/**
 * Context for a rendered block page: preview in the editor and
 * the system page's own content (what the `pageContent` block shows).
 */
export const BlockPageContext = createContext<{
  preview: boolean;
  nativeContent?: ReactNode;
  /** The page's language, when known (the editor's preview); otherwise blocks use the visitor's. */
  lang?: AppLanguage;
}>({ preview: false });
