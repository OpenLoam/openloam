import { useEffect, useSyncExternalStore } from 'react';
import { abandonFailedChunks, getChunkState, subscribeChunks } from '@/lib/chunkLoader';

export const useChunkState = () => useSyncExternalStore(subscribeChunks, getChunkState);

// Loading areas on screen. They show the state themselves, so ChunkStatus does not repeat it.
let areas = 0;
const listeners = new Set<() => void>();
const change = (by: number) => { areas += by; listeners.forEach((l) => l()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useRegisterLoadingArea(): void {
  useEffect(() => {
    change(1);
    return () => {
      change(-1);
      if (areas === 0 && getChunkState().failure) abandonFailedChunks(); // the place of what failed is gone
    };
  }, []);
}

export const useHasLoadingArea = () => useSyncExternalStore(subscribe, () => areas > 0);
