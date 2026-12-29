import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/react';
import i18n from '@/i18n';
import { forgetTypedInput, hasUnsavedChanges } from '@/lib/unsavedChanges';
import { RichTextEditor } from '@/components/RichTextEditorImpl';
import { QuizRenderer } from '@/pages/AppLesson';
import { CopyToInstructorDialog } from '@/components/admin/courses/CopyToInstructorDialog';
import { copyCourseToInstructor } from '@/lib/courseExport/duplicate';

vi.mock('@/lib/courseExport/duplicate', () => ({ copyCourseToInstructor: vi.fn() }));

/** Parts that hold something unsaved without the browser firing an `input` event. */
const app = (ui: JSX.Element) => <QueryClientProvider client={new QueryClient()}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>;
afterEach(() => { cleanup(); forgetTypedInput(); });

describe('unsaved without an input event', () => {
  it('the text editor: what is pasted or formatted counts, its first content does not', async () => {
    const onChange = vi.fn();
    const { container, rerender } = render(app(<RichTextEditor labelledBy="label" content="<p>Saved text</p>" onChange={onChange} />));
    await waitFor(() => expect(container.querySelector('.ProseMirror')).not.toBeNull());
    rerender(app(<RichTextEditor labelledBy="label" content="<h2>Another lesson</h2><table><tbody><tr><td>x</td></tr></tbody></table>" onChange={onChange} />));
    expect(container.querySelector('.ProseMirror')).toHaveTextContent('Another lesson');
    expect(hasUnsavedChanges()).toBe(false);
    const { editor } = container.querySelector('.ProseMirror') as unknown as { editor: Editor };
    // What a paste ends in; jsdom has no ClipboardEvent
    act(() => { editor.view.dispatch(editor.state.tr.insertText('Pasted').setMeta('paste', true)); });
    expect(onChange).toHaveBeenCalled();
    expect(hasUnsavedChanges()).toBe(true);
    forgetTypedInput();
    act(() => { editor.chain().selectAll().toggleBold().run(); });
    expect(hasUnsavedChanges()).toBe(true);
  });

  it('answers in a quiz count until they are cleared', async () => {
    await i18n.changeLanguage('en');
    const questions = [{ id: 'q', question: 'Q', options: ['Yes', 'No'], correctIndex: 0 }];
    render(<QuizRenderer questionsJson={JSON.stringify({ questions })} />);
    expect(hasUnsavedChanges()).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    expect(hasUnsavedChanges()).toBe(true);
  });

  it('a course copy in progress counts until it is done, also when its tab has been left', async () => {
    await i18n.changeLanguage('en');
    let done: () => void = () => {};
    vi.mocked(copyCourseToInstructor).mockReturnValue(new Promise((r) => { done = () => r(undefined as never); }));
    const { unmount } = render(app(
      <CopyToInstructorDialog course={{ id: 'c', title: 'C' }} instructors={[{ id: 'i', name: 'Alex', email: null } as never]} onClose={() => {}} />,
    ));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'i' } });
    fireEvent.click(screen.getAllByRole('button').find((b) => /copy/i.test(b.textContent ?? ''))!);
    expect(hasUnsavedChanges()).toBe(true);
    unmount();
    expect(hasUnsavedChanges()).toBe(true);
    await act(async () => done());
    expect(hasUnsavedChanges()).toBe(false);
  });
});
