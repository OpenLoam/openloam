import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANNOUNCE_DELAY_MS, StatusMessage } from './StatusMessage';

describe('StatusMessage', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('an error is an alert and a result a status; plain text is neither', () => {
    const { rerender } = render(<StatusMessage kind="error" id="e">Wrong</StatusMessage>);
    expect(screen.getByRole('alert')).toHaveTextContent('Wrong');
    expect(screen.getByRole('alert')).toHaveAttribute('id', 'e');
    rerender(<StatusMessage kind="status">Saved</StatusMessage>);
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    rerender(<StatusMessage kind="text">Always here</StatusMessage>);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Always here')).toBeInTheDocument();
  });

  it('a status shows its text at once and puts it into the region again, so that it is announced', () => {
    render(<StatusMessage kind="status"><p>Saved</p></StatusMessage>);
    const region = screen.getByRole('status');
    const first = screen.getByText('Saved');
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS); });
    expect(screen.getByRole('status')).toBe(region);
    expect(screen.getByText('Saved')).not.toBe(first);
    const second = screen.getByText('Saved');
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS * 10); });
    expect(screen.getByText('Saved')).toBe(second);
  });

  it.each(['error', 'text'] as const)('%s is not put in twice', (kind) => {
    render(<StatusMessage kind={kind}><p>Message</p></StatusMessage>);
    const first = screen.getByText('Message');
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS * 10); });
    expect(screen.getByText('Message')).toBe(first);
  });

  it('is announced when it turns from plain text into a result', () => {
    const { rerender } = render(<StatusMessage kind="text"><p>Done</p></StatusMessage>);
    const first = screen.getByText('Done');
    rerender(<StatusMessage kind="status"><p>Done</p></StatusMessage>);
    act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS); });
    expect(screen.getByText('Done')).not.toBe(first);
  });
});
