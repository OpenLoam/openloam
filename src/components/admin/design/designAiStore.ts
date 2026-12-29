import { supabase } from '@/integrations/supabase/client';
import type { DesignChanges } from '@/lib/designProposals';

/**
 * Proposals from AI design over MCP (migration 20261223210000). The table is missing in the generated
 * types until they are regenerated, hence the local type and the untyped client. The keys: src/lib/aiKeys.ts.
 */
export const DESIGN_PROPOSALS_QUERY = ['design-proposals'] as const;

export interface DesignProposal { id: string; name: string; note: string; changes: DesignChanges; created_at: string }

type Result<T> = PromiseLike<{ data: T | null; error: { message: string; hint?: string } | null }>;
interface Table<T> {
  select(c: string): { order(c: string, o: { ascending: boolean }): Result<T[]> };
  delete(): { eq(c: string, v: string): Result<null> };
}
const client = supabase as unknown as {
  from<T>(t: string): Table<T>;
};

async function run<T>(q: Result<T>): Promise<T | null> {
  const { data, error } = await q;
  if (error) throw Object.assign(new Error(error.message), { hint: error.hint });
  return data;
}

export const fetchDesignProposals = async () =>
  (await run(client.from<DesignProposal>('design_proposals').select('id, name, note, changes, created_at').order('created_at', { ascending: false }))) ?? [];
export const deleteDesignProposal = (id: string) => run(client.from('design_proposals').delete().eq('id', id));
