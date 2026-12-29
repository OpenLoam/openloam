import { Fragment, useEffect, useState, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Long enough for screen readers to have registered the live region. */
export const ANNOUNCE_DELAY_MS = 150;

type Props = Omit<HTMLAttributes<HTMLDivElement>, 'role'> & {
  /**
   * `error`: read out at once (role="alert"). `status`: a result, read out when the screen reader is idle.
   * `text`: looks the same but is not announced, for what was on the page all along.
   */
  kind: 'error' | 'status' | 'text';
  /** The bordered error box above a form. */
  boxed?: boolean;
  children: ReactNode;
};

/**
 * The site's message after something the visitor did. Render it when there is something to say;
 * keep buttons and links that belong to the result outside, or they are read out as part of it.
 *
 * Screen readers read *changes* in a `status` region, not what it held when it appeared (an inserted
 * `alert` is read). The content is therefore put in once more after a moment. Nothing changes on screen.
 */
export function StatusMessage({ kind, boxed, className, children, ...rest }: Props) {
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (kind !== 'status') return;
    const id = setTimeout(() => setRound((n) => n + 1), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(id);
  }, [kind]);

  return (
    <div
      {...rest}
      role={kind === 'error' ? 'alert' : kind === 'status' ? 'status' : undefined}
      className={cn(
        kind === 'error' && 'text-destructive',
        boxed && 'bg-destructive/10 text-sm rounded-lg px-4 py-3 mb-4 border border-destructive/20',
        className,
      )}
    >
      <Fragment key={round}>{children}</Fragment>
    </div>
  );
}
