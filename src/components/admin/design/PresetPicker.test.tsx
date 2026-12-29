import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import i18n from '@/i18n';
import { PresetPicker } from './PresetPicker';

const loadFont = vi.hoisted(() => vi.fn((_id: string) => Promise.resolve()));
vi.mock('@/lib/fonts', async (orig) => ({ ...(await orig<typeof import('@/lib/fonts')>()), loadFont }));

const items = [
  { id: 'a', label: 'Skog', description: 'Grön', swatches: ['#111', '#222', '#333'] },
  { id: 'b', label: 'Hav', description: 'Blå', swatches: ['#444', '#555', '#666'] },
];

describe('PresetPicker', () => {
  afterEach(() => i18n.changeLanguage('sv'));

  it('is closed by default and shows the current preset in the heading', async () => {
    await i18n.changeLanguage('sv');
    render(<PresetPicker items={items} activeId="a" currentLabel="Skog" onSelect={() => {}} />);
    expect(screen.getByText('Förval: Skog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Hav/ })).toBeNull();
  });

  it('shows "Eget" when no preset applies', async () => {
    await i18n.changeLanguage('sv');
    render(<PresetPicker items={items} activeId={undefined} currentLabel={undefined} onSelect={() => {}} />);
    expect(screen.getByText('Förval: Eget')).toBeTruthy();
  });

  it('selects the preset on click on the whole tile and marks the selected one', async () => {
    await i18n.changeLanguage('sv');
    const onSelect = vi.fn();
    render(<PresetPicker items={items} activeId="a" currentLabel="Skog" onSelect={onSelect} />);
    fireEvent.click(screen.getByText(/^Förval:/));
    const hav = screen.getByRole('button', { name: /Hav/ });
    expect(hav.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: /Skog/, pressed: true })).toBeTruthy();
    fireEvent.click(hav);
    expect(onSelect).toHaveBeenCalledWith('b');
  });

  it('shows each preset in its own fonts and loads them only when opened', async () => {
    await i18n.changeLanguage('sv');
    loadFont.mockClear();
    const withFonts = [
      { ...items[0], fonts: { heading: 'lora' as const, body: 'work-sans' as const } },
      { ...items[1], fonts: { heading: 'lora' as const, body: 'lora' as const } },
    ];
    render(<PresetPicker items={withFonts} activeId={undefined} currentLabel={undefined} onSelect={() => {}} />);
    expect(loadFont).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(/^Förval:/));
    expect(loadFont.mock.calls.map((c) => c[0]).sort()).toEqual(['lora', 'work-sans']);
    expect(screen.getByText('Skog').style.fontFamily).toContain('Lora');
    expect(screen.getByText('Grön').style.fontFamily).toContain('Work Sans');
    expect(screen.getByText('Lora / Work Sans')).toBeTruthy();
    expect(screen.getByText('Lora')).toBeTruthy();
  });
});
