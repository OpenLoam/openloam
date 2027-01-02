import type { QuizQuestion } from '@/components/QuizBuilder';

/** As many options as the course export allows (`quizQuestionV1`). */
export const MAX_OPTIONS = 20;

type Options = Pick<QuizQuestion, 'options' | 'correctIndex' | 'shuffle' | 'showCount'>;

/** The places in `options` a participant can meet: those left empty in the editor are not shown. */
const usable = (q: Options) => q.options.map((_, i) => i).filter((i) => q.options[i].trim() || i === q.correctIndex);

/** What a participant gets: how many of the written options, and whether the order is random. */
export function quizSelection(q: Options): { shown: number; of: number; random: boolean } {
  const of = usable(q).length;
  const count = q.showCount;
  const fewer = typeof count === 'number' && Number.isInteger(count) && count >= 2 && count < of;
  return { shown: fewer ? count : of, of, random: fewer || q.shuffle === true };
}

function shuffled<T>(list: T[], random: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The options to show, as places in `options`, in the order to show them. The right one is always among them.
 * The answers are still marked by the place in `options`, never by the place on the screen.
 */
export function pickOptions(q: Options, random: () => number = Math.random): number[] {
  const all = usable(q);
  const { shown, random: mix } = quizSelection(q);
  if (!mix) return all;
  const right = all.filter((i) => i === q.correctIndex);
  const others = shuffled(all.filter((i) => i !== q.correctIndex), random);
  return shuffled([...right, ...others.slice(0, shown - right.length)], random);
}
