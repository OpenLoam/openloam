// Reading and writing `blog_redirects`. Reading is public
// (RLS), writing admin only. Normalisation and target rules: `redirectPath.ts`.
import { supabase } from '@/integrations/supabase/client';
import { isSafeRedirectTarget, normalizeRedirectPath } from './redirectPath';
import { currentPath } from './routes';

export type BlogRedirect = {
  id: string;
  from_path: string;
  to_path: string;
  post_id: string | null;
  created_at: string;
};

/** Internal target for an old address, or null. Chains are never followed. */
export async function lookupRedirect(pathAndSearch: string): Promise<string | null> {
  const from = normalizeRedirectPath(pathAndSearch);
  if (!from) return null;
  const { data, error } = await supabase.from('blog_redirects').select('to_path').eq('from_path', from).maybeSingle();
  if (error || !data) return null;
  return isSafeRedirectTarget(data.to_path) ? currentPath(data.to_path) : null;
}

export async function listRedirects(): Promise<BlogRedirect[]> {
  const { data, error } = await supabase
    .from('blog_redirects')
    .select('id, from_path, to_path, post_id, created_at')
    .order('created_at', { ascending: false })
    .limit(5000);
  if (error) throw error;
  return (data ?? []) as BlogRedirect[];
}

export type RedirectInputError = 'from_invalid' | 'to_invalid' | 'same';

/** Validates a new pair from the admin form; returns normalised values or an error. */
export function validateRedirectInput(
  fromRaw: string,
  toRaw: string,
): { ok: true; from: string; to: string } | { ok: false; error: RedirectInputError } {
  const from = normalizeRedirectPath(fromRaw);
  if (!from) return { ok: false, error: 'from_invalid' };
  const to = toRaw.trim();
  if (!isSafeRedirectTarget(to)) return { ok: false, error: 'to_invalid' };
  if (from === to.toLowerCase()) return { ok: false, error: 'same' };
  return { ok: true, from, to };
}

export async function addRedirect(from: string, to: string): Promise<void> {
  const { error } = await supabase.from('blog_redirects').insert({ from_path: from, to_path: to });
  if (error) throw error;
}

export async function deleteRedirect(id: string): Promise<void> {
  const { error } = await supabase.from('blog_redirects').delete().eq('id', id);
  if (error) throw error;
}
