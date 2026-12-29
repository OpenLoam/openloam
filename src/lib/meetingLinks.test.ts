import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
import { fetchMeetingLink, fetchMeetingLinks, waitForMeetingLink } from './meetingLinks';

const row = (item_id: string, url: string | null, company_url: string | null = null) => ({ item_id, url, company_url });
beforeEach(() => rpc.mockReset());

describe('meeting links', () => {
  it('gives the links by id, and an empty one as null', async () => {
    rpc.mockResolvedValue({ data: [row('a', 'https://x', 'https://y'), row('b', '')], error: null });
    const links = await fetchMeetingLinks('service');
    expect(rpc).toHaveBeenCalledWith('get_meeting_links', { p_kind: 'service' });
    expect([links.get('a'), links.get('b'), links.get('c')]).toEqual([{ url: 'https://x', companyUrl: 'https://y' }, { url: null, companyUrl: null }, undefined]);
  });

  it('throws when they cannot be read, so that a form never saves an empty link by mistake', async () => {
    rpc.mockResolvedValue({ data: null, error: new Error('down') });
    await expect(fetchMeetingLinks('course')).rejects.toThrow('down');
  });

  it('asks for one id, and for none without a call', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await fetchMeetingLink('event', 'e1')).toBeNull();
    expect(rpc).toHaveBeenCalledWith('get_meeting_links', { p_kind: 'event', p_ids: ['e1'] });
    await fetchMeetingLinks('event', []);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('after a payment: asks until the purchase is confirmed, also past a read error', async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: null, error: new Error('down') })
      .mockResolvedValue({ data: [row('e1', 'https://room')], error: null });
    expect(await waitForMeetingLink('event', 'e1', { timeoutMs: 1000, pollMs: 5 })).toEqual({ url: 'https://room', companyUrl: null });
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it('gives up after the time limit', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await waitForMeetingLink('event', 'e1', { timeoutMs: 20, pollMs: 5 })).toBeNull();
  });
});
