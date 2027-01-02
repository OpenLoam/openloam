import { useState } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { QuizBuilder, type QuizQuestion } from './QuizBuilder';

let latest: QuizQuestion[] = [];
function Editor({ correctIndex, options = ['Three', 'Four', 'Five'] }: { correctIndex: number; options?: string[] }) {
  const [questions, setQuestions] = useState<QuizQuestion[]>([{ id: 'q', question: 'Two plus two?', options, correctIndex, explanation: '' }]);
  latest = questions;
  return <QuizBuilder questions={questions} onChange={setQuestions} />;
}
const remove = (name: string) => screen.getByRole('button', { name: `Remove: ${name}` });
const correct = () => latest[0].options[latest[0].correctIndex];

beforeEach(async () => { await i18n.changeLanguage('en'); });

it('keeps the mark on the correct answer when one above or below it is removed', () => {
  const { unmount } = render(<Editor correctIndex={1} />);
  fireEvent.click(remove('Three'));
  expect(latest[0].options).toEqual(['Four', 'Five']);
  expect(correct()).toBe('Four');
  unmount();
  render(<Editor correctIndex={1} />);
  fireEvent.click(remove('Five'));
  expect(correct()).toBe('Four');
});

it('does not remove the correct answer until another one is marked', () => {
  render(<Editor correctIndex={1} />);
  expect(remove('Four')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Mark as correct answer: Five' }));
  fireEvent.click(remove('Four'));
  expect(latest[0].options).toEqual(['Three', 'Five']);
  expect(correct()).toBe('Five');
});

it('says when the correct answer is empty', () => {
  render(<Editor correctIndex={2} options={['Three', 'Four', '']} />);
  expect(screen.getByText('The answer marked as correct is empty.')).toBeInTheDocument();
});
