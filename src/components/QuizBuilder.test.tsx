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

it('chooses how many options to show, and says what the participant gets', () => {
  render(<Editor correctIndex={1} options={['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']} />);
  const count = screen.getByRole('combobox', { name: 'Number of options to show' });
  const random = screen.getByRole('checkbox', { name: 'Show in random order' });
  expect(random).not.toBeChecked();
  expect(screen.queryByText(/^Shows/)).toBeNull();
  fireEvent.change(count, { target: { value: '4' } });
  expect(latest[0].showCount).toBe(4);
  expect(screen.getByText(/^Shows 4 of 9: the correct answer and 3 others at random\./)).toBeInTheDocument();
  // Fewer than all is always random
  expect(random).toBeChecked();
  expect(random).toBeDisabled();
  fireEvent.change(count, { target: { value: '' } });
  expect(random).not.toBeChecked();
  fireEvent.click(random);
  expect(latest[0]).toMatchObject({ shuffle: true });
  expect(screen.getByText(/^Shows all 9 in random order\./)).toBeInTheDocument();
  fireEvent.click(random);
  // Back to how an older question is stored
  expect(JSON.parse(JSON.stringify(latest[0]))).not.toHaveProperty('shuffle');
  expect(JSON.parse(JSON.stringify(latest[0]))).not.toHaveProperty('showCount');
});

it('keeps the chosen number when options are removed, and takes up to 20 options', () => {
  const { unmount } = render(<Editor correctIndex={0} options={['a', 'b', 'c', 'd']} />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '4' } });
  fireEvent.click(remove('d'));
  expect(screen.getByRole('combobox')).toHaveValue('4');
  expect(screen.getByText(/^Shows all 3, in the order/)).toBeInTheDocument();
  unmount();
  render(<Editor correctIndex={0} options={Array.from({ length: 19 }, (_, i) => `o${i}`)} />);
  fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
  expect(latest[0].options).toHaveLength(20);
  expect(screen.queryByRole('button', { name: 'Add option' })).toBeNull();
});
