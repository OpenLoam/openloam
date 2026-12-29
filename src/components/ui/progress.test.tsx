import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Progress } from './progress';

afterEach(() => vi.restoreAllMocks());

describe('Progress', () => {
  it.each([
    [35, '35'], [0, '0'], [130, '100'], [-5, '0'], [Number.NaN, null], [undefined, null], [null, null],
  ])('value %s gives aria-valuenow %s without errors', (value, expected) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Progress value={value} aria-label="Progress" />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe(expected);
    expect(error).not.toHaveBeenCalled();
  });
});
