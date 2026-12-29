import { useState } from 'react';
import { UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';

/** The instructor's photo, or a symbol when there is none or it cannot be loaded. Decorative: the name is always next to it. */
export function InstructorPhoto({ src, className }: { src: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={cn('shrink-0 rounded-full overflow-hidden bg-muted flex items-center justify-center', className)}>
      {src && failed !== src
        ? <img src={src} alt="" loading="lazy" className="w-full h-full object-cover" onError={() => setFailed(src)} />
        : <UserRound className="w-1/2 h-1/2 text-muted-foreground/50" aria-hidden="true" />}
    </span>
  );
}
