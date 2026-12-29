import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';

const STARS = [1, 2, 3, 4, 5];

/** Choose 1–5 stars. Radio buttons, so that it works with a keyboard and is read as "3 stars out of 5". */
export function StarRatingInput({ value, onChange }: { value: number; onChange: (rating: number) => void }) {
  const { t } = useTranslation('common');
  const name = useId();
  return (
    <fieldset className="flex gap-1 group/stars">
      <legend className="sr-only">{t('stars.label')}</legend>
      {STARS.map((i) => (
        <label key={i} className="p-0.5 cursor-pointer rounded has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
          <input type="radio" name={name} value={i} checked={value === i} onChange={() => onChange(i)} className="sr-only" />
          <span className="sr-only">{t('stars.ofFive', { count: i })}</span>
          <Star aria-hidden="true" className={cn('w-6 h-6 transition-colors hover:text-amber-500', i <= value ? 'text-amber-400 fill-amber-400' : 'text-muted-foreground')} />
        </label>
      ))}
      {value > 0 && <span aria-hidden="true" className="text-xs text-muted-foreground self-center ml-1">{value}/5</span>}
    </fieldset>
  );
}

/** A given rating. The stars are one picture with a text. */
export function StarRating({ value, className = 'w-4 h-4' }: { value: number | null; className?: string }) {
  const { t } = useTranslation('common');
  if (!value) return null;
  return (
    <span role="img" aria-label={t('stars.ofFive', { count: value })} className="inline-flex gap-0.5">
      {STARS.map((i) => <Star key={i} aria-hidden="true" className={cn(className, i <= value ? 'text-amber-400 fill-amber-400' : 'text-muted-foreground/30')} />)}
    </span>
  );
}
