import { Loader2 } from 'lucide-react';
import { ChunkMessage } from '@/components/ChunkMessage';
import { Navbar } from '@/components/Navbar';
import { cn } from '@/lib/utils';
import { useChunkState, useRegisterLoadingArea } from '@/hooks/useChunkState';

/** The place of a part that is being fetched: a spinner, or what went wrong. */
export function PartLoading({ className = 'min-h-[60vh]' }: { className?: string }) {
  const { failure } = useChunkState();
  useRegisterLoadingArea();
  return (
    <div data-page-loading aria-busy={!failure} className={cn('flex justify-center px-4 py-16', className)}>
      {failure
        ? <div className="max-w-md text-center"><ChunkMessage failure={failure} /></div>
        : <Loader2 className="w-8 h-8 animate-spin text-primary" aria-hidden="true" />}
    </div>
  );
}

/** Before the first page has been fetched: the site's header, so that it stays where it is. */
export function PageLoading() {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main><PartLoading /></main>
    </div>
  );
}
