import { buildCampaignTemplate, campaignPageSlug, campaignPath } from './campaignPages';
import { collectIssues, parseBlocksDoc } from './parse';
import { SLUG_RE } from './paths';

describe('campaign pages', () => {
  it('the template follows the ordinary layout\'s order', () => {
    const doc = buildCampaignTemplate();
    expect(doc.blocks.map((b) => b.type)).toEqual([
      'campaignHero', 'campaignCountdown', 'campaignCoupon', 'campaignVideo', 'campaignBody', 'campaignOffers', 'campaignFreebie',
    ]);
    // None of the campaign's content is copied in: the blocks read it from the campaign.
    expect(doc.blocks.find((b) => b.type === 'campaignVideo')?.props).toEqual({ caption: '' });
    expect(doc.blocks.find((b) => b.type === 'campaignBody')?.props).toEqual({});
    expect(new Set(doc.blocks.map((b) => b.id)).size).toBe(doc.blocks.length);
    // The template passes its own parser without warnings and has no errors on a campaign page.
    const { warnings } = parseBlocksDoc(doc);
    expect(warnings).toEqual([]);
    expect(collectIssues(doc, undefined, { campaign: true })).toEqual([]);
  });

  it('campaign blocks outside a campaign page give a warning, and the campaign hero counts as hero', () => {
    const doc = buildCampaignTemplate();
    const codes = collectIssues(doc).map((i) => i.code);
    expect(codes.filter((c) => c === 'campaignBlockUnused')).toHaveLength(7);
    expect(codes.every((c) => c === 'campaignBlockUnused')).toBe(true);

    const twoHeroes = parseBlocksDoc({ v: 1, blocks: [
      { id: 'a', type: 'campaignHero', props: {} },
      { id: 'b', type: 'hero', props: { title: 'X' } },
    ] }).doc;
    expect(collectIssues(twoHeroes, undefined, { campaign: true }).map((i) => i.code)).toEqual(['multipleHeroes']);
  });

  it('the page\'s slug is valid and unique per campaign; the address is the campaign\'s', () => {
    expect(campaignPageSlug('var-2027', 'abc')).toBe('kampanj-var-2027');
    expect(campaignPageSlug('Vår Kampanj!', 'abc')).toBe('kampanj-var-kampanj');
    expect(campaignPageSlug('---', '1234ABCD-ef')).toBe('kampanj-1234abcd');
    expect(campaignPageSlug('x'.repeat(200), 'a')).toMatch(SLUG_RE);
    expect(campaignPageSlug('x'.repeat(200), 'a').length).toBeLessThanOrEqual(100);
    expect(campaignPath('var', 'sv')).toBe('/sv/campaign/var');
    expect(campaignPath('var', 'en')).toBe('/en/campaign/var');
  });
});
