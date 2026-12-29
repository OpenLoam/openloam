import { describe, expect, it } from 'vitest';
import { siteConfig } from './site';

describe('siteConfig', () => {
  it('has the same default values as before', () => {
    expect(siteConfig.cal.embedUrl).toBe('https://app.cal.com/embed/embed.js');
    expect(siteConfig.cal.origin).toBe('https://app.cal.com');
    expect(siteConfig.discord.guildId).toBe('');
  });
});
