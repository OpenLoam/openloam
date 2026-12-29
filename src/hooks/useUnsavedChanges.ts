import { useEffect } from 'react';
import { registerUnsaved } from '@/lib/unsavedChanges';

/** Tells the app that the calling form has unsaved changes, so it never reloads by itself. */
export function useUnsavedChanges(dirty: boolean): void {
  useEffect(() => (dirty ? registerUnsaved() : undefined), [dirty]);
}
