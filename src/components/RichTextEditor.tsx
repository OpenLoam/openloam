import { Suspense, type ComponentProps } from 'react';
import { PartLoading } from '@/components/PageLoading';
import { lazyPart } from '@/lib/lazyPage';

const Editor = lazyPart(() => import('./RichTextEditorImpl').then((m) => ({ default: m.RichTextEditor })));

/** The rich text editor. Fetched when it is first shown: Tiptap is as large as half the rest of admin. */
export function RichTextEditor(props: ComponentProps<typeof Editor>) {
  return (
    <Suspense fallback={<PartLoading className="min-h-[300px] rounded-lg border border-border" />}>
      <Editor {...props} />
    </Suspense>
  );
}
