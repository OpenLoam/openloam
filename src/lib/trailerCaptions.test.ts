import { describe, expect, it } from 'vitest';
import { cleanVtt, MAX_CAPTIONS_LENGTH, parseTrailerCaptions } from './trailerCaptions';

const vtt = 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n';

describe('captions for a trailer', () => {
  it('takes a WebVTT file, with or without a byte order mark and with any line breaks', () => {
    expect(cleanVtt(vtt)).toBe(vtt);
    expect(cleanVtt(`\uFEFF${vtt.replace(/\n/g, '\r\n')}`)).toBe(vtt);
    expect(cleanVtt(vtt.replace('WEBVTT', 'WEBVTT - English'))).not.toBeNull();
  });

  it('refuses everything else', () => {
    for (const text of ['', '1\n00:00:00,000 --> 00:00:02,000\nHello', 'WEBVTTX\n\n00:00.000 --> 00:02.000', 'WEBVTT\n', '<script>alert(1)</script>',
      vtt + String.fromCharCode(0), vtt + 'x'.repeat(MAX_CAPTIONS_LENGTH)]) expect(cleanVtt(text)).toBeNull();
    for (const value of [null, 'x', [], {}, { lang: 'en' }, { lang: 'EN"', vtt }, { lang: 'en', vtt: 'no' }]) expect(parseTrailerCaptions(value)).toBeNull();
    expect(parseTrailerCaptions({ lang: 'en', vtt, more: 1 })).toEqual({ lang: 'en', vtt });
  });
});
