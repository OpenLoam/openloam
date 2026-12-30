import { Fragment } from 'react';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { cachedMotion } from '@/lib/motion';

/**
 * A heading that a lively theme shows word by word. The words are plain inline spans with ordinary spaces between
 * them, so a screen reader, a search engine and a copied text still get one sentence. Otherwise just the text.
 */
export function MotionWords({ text, start = 0 }: { text: string; /** Words before this text. */ start?: number }) {
  const { tokens, isLoaded } = useDesignTokens();
  // The same level as MotionScope: words that turn up after the hero has played would play it again
  if ((isLoaded ? tokens.motion : cachedMotion()) !== 'lively') return <>{text}</>;
  return (
    <>
      {text.split(' ').map((word, i) => (
        <Fragment key={i}>
          {i > 0 && ' '}
          <span className="motion-word" style={{ '--motion-k': Math.min(start + i, 14) } as React.CSSProperties}>{word}</span>
        </Fragment>
      ))}
    </>
  );
}
