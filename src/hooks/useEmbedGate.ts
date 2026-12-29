import { useEffect } from 'react';
import { installEmbedGateListener } from '@/lib/embedGate';

/** Mounted once in the app (App.tsx): activates click-to-load placeholders inside sanitized HTML. */
export function useEmbedGate(): void {
  useEffect(() => installEmbedGateListener(), []);
}
