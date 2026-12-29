import { act, fireEvent, render, screen } from '@testing-library/react';
import { clearEmbedConsent } from '@/lib/embedConsent';
import '@/i18n';
import { EmbedGate } from './EmbedGate';

beforeEach(() => localStorage.clear());

describe('EmbedGate', () => {
  it('unknown host (outside EMBED_RULES) gets a generic surface with the host name and no "alltid" button', () => {
    render(<EmbedGate src="https://fast.wistia.net/embed/iframe/x"><iframe title="film" src="https://fast.wistia.net/embed/iframe/x" /></EmbedGate>);
    expect(screen.queryByTitle('film')).toBeNull();
    expect(screen.getAllByText(/fast\.wistia\.net/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Tillåt alltid|Always allow/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /(Ladda|Load) .*fast\.wistia\.net/ }));
    expect(screen.getByTitle('film')).toBeInTheDocument();
  });

  it('Bunny loads directly, known provider requires a click', () => {
    const bunny = 'https://iframe.mediadelivery.net/embed/1/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const { unmount } = render(<EmbedGate src={bunny}><iframe title="b" src={bunny} /></EmbedGate>);
    expect(screen.getByTitle('b')).toBeInTheDocument();
    unmount();
    render(<EmbedGate src="https://cal.com/"><p>boka</p></EmbedGate>);
    expect(screen.queryByText('boka')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /(Ladda|Load) .*Cal\.com/ }));
    expect(screen.getByText('boka')).toBeInTheDocument();
  });
});

describe('EmbedGate withdrawal', () => {
  it('"always allow" relies on the saved choice, so withdrawing it shows the placeholder again', () => {
    const src = 'https://player.vimeo.com/video/1';
    render(<EmbedGate src={src}><iframe title="v" src={src} /></EmbedGate>);
    fireEvent.click(screen.getByText(/(Tillåt alltid|Always allow).*Vimeo/));
    expect(screen.getByTitle('v')).toBeInTheDocument();
    act(() => clearEmbedConsent());
    expect(screen.queryByTitle('v')).toBeNull();
    expect(screen.getByRole('button', { name: /(Ladda|Load) .*Vimeo/ })).toBeInTheDocument();
  });

  it('a one-time load stays after the saved choices are withdrawn', () => {
    const src = 'https://player.vimeo.com/video/1';
    render(<EmbedGate src={src}><iframe title="v" src={src} /></EmbedGate>);
    fireEvent.click(screen.getByRole('button', { name: /(Ladda|Load) .*Vimeo/ }));
    act(() => clearEmbedConsent());
    expect(screen.getByTitle('v')).toBeInTheDocument();
  });

  it('"always allow" still loads the embed when the choice cannot be saved', () => {
    const src = 'https://player.vimeo.com/video/1';
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      render(<EmbedGate src={src}><iframe title="v" src={src} /></EmbedGate>);
      fireEvent.click(screen.getByText(/(Tillåt alltid|Always allow).*Vimeo/));
      expect(screen.getByTitle('v')).toBeInTheDocument();
    } finally {
      setItem.mockRestore();
    }
  });
});
