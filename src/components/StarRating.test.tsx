import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import { StarRating, StarRatingInput } from './StarRating';

describe('star rating', () => {
  beforeAll(async () => { await i18n.changeLanguage('en'); });

  it('is a group of named radio buttons', () => {
    const onChange = vi.fn();
    render(<StarRatingInput value={3} onChange={onChange} />);
    expect(screen.getByRole('group', { name: 'Rating' })).toBeTruthy();
    const names = screen.getAllByRole('radio').map((r) => r.closest('label')!.textContent);
    expect(names).toEqual(['1 star out of 5', ...[2, 3, 4, 5].map((n) => `${n} stars out of 5`)]);
    expect((screen.getByRole('radio', { name: '3 stars out of 5' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: '5 stars out of 5' }));
    expect(onChange).toHaveBeenCalledWith(5);
  });

  it('a given rating is read as one text, and no rating as nothing', () => {
    const { rerender, container } = render(<StarRating value={4} />);
    expect(screen.getByRole('img', { name: '4 stars out of 5' })).toBeTruthy();
    rerender(<StarRating value={null} />);
    expect(container.innerHTML).toBe('');
  });
});
