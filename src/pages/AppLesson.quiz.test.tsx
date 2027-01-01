import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import i18n from '@/i18n';
import { QuizRenderer } from './AppLesson';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const questions = [
  { id: 'q1', question: 'Capital of Sweden?', options: ['Stockholm', 'Gothenburg'], correctIndex: 0 },
  { id: 'q2', question: 'Two plus two?', options: ['Three', 'Four', 'Five'], correctIndex: 1 },
];
const option = (name: string | RegExp) => screen.getByRole('radio', { name });

describe('quiz', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    render(<QuizRenderer questionsJson={JSON.stringify({ questions })} />);
  });
  afterEach(cleanup);

  it('each question is a group with the question as its name and one choice', () => {
    const first = screen.getByRole('group', { name: /Capital of Sweden\?/ });
    expect(first.tagName).toBe('FIELDSET');
    expect(within(first).getAllByRole('radio')).toHaveLength(2);
    fireEvent.click(option('Stockholm'));
    fireEvent.click(option('Four'));
    expect(option('Stockholm')).toBeChecked();
    expect(option('Four')).toBeChecked();
    fireEvent.click(option('Gothenburg'));
    expect(option('Stockholm')).not.toBeChecked();
    expect(option('Four')).toBeChecked();
  });

  it('says in words which answer was given and which is right, and reads out the result', () => {
    const submit = screen.getByRole('button');
    expect(submit).toBeDisabled();
    fireEvent.click(option('Gothenburg'));
    fireEvent.click(option('Four'));
    expect(screen.queryByText('Correct answer')).toBeNull();
    fireEvent.click(submit);
    expect(option(/^Gothenburg\s*Your answer$/)).toBeChecked();
    expect(option(/^Stockholm\s*Correct answer$/)).not.toBeChecked();
    expect(option(/^Four\s*Your answer · Correct answer$/)).toBeChecked();
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled());
    expect(screen.getByRole('status')).toHaveTextContent('1/2');
    // The button is not part of what is read out
    expect(within(screen.getByRole('status')).queryByRole('button')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    screen.getAllByRole('radio').forEach((r) => expect(r).not.toBeChecked());
    expect(screen.queryByRole('status')).toBeNull();
  });
});

it('leaves out what was never filled in, so that the quiz can be handed in', async () => {
  await i18n.changeLanguage('en');
  render(<QuizRenderer questionsJson={JSON.stringify({ questions: [
    { id: 'q1', question: 'Capital of Sweden?', options: ['', 'Gothenburg', 'Stockholm'], correctIndex: 2 },
    { id: 'q2', question: '', options: ['', ''], correctIndex: 0 },
  ] })} />);
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  fireEvent.click(option('Stockholm'));
  fireEvent.click(screen.getByRole('button', { name: 'Check my answers' }));
  expect(screen.getByRole('status')).toHaveTextContent('1/1');
  cleanup();
});

it('shows a selection that stays while answering and in the result, and a new one at the next try', async () => {
  await i18n.changeLanguage('en');
  const options = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'right', 'i'];
  const json = JSON.stringify({ questions: [{ id: 'q', question: 'Q?', options, correctIndex: 7, showCount: 4 }] });
  const { rerender } = render(<QuizRenderer questionsJson={json} />);
  const shown = () => screen.getAllByRole('radio').map((r) => r.closest('label')!.querySelector('span')!.textContent);
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const first = shown();
    expect(first).toHaveLength(4);
    expect(first).toContain('right');
    seen.add(first.join());
    fireEvent.click(option('right'));
    rerender(<QuizRenderer questionsJson={json} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check my answers' }));
    expect(shown()).toEqual(first);
    expect(option(/^right\s*Your answer · Correct answer$/)).toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent('1/1');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  }
  expect(seen.size).toBeGreaterThan(1);
  cleanup();
});
