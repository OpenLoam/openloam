import { useEffect } from 'react';
import { installPrintImageLoader } from '@/lib/lazyImages';

/** Mounted once in the app (App.tsx): loads waiting images before printing. */
export function usePrintImages(): void {
  useEffect(() => installPrintImageLoader(), []);
}
