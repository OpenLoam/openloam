import { useEffect } from 'react';
import { installH5pResizeListener } from '@/lib/h5pResize';

/** Mounted once in the app (App.tsx): gives H5P embeds automatic height. */
export function useH5pResize(): void {
  useEffect(() => installH5pResizeListener(), []);
}
