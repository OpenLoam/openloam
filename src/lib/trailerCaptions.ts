import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';

/** Captions for a trailer that is a video file: `courses.trailer_captions`. `vtt` is the text of a WebVTT file. */
export type TrailerCaptions = { lang: string; vtt: string };

/** The same limit as in the database (courses_trailer_captions_check). */
export const MAX_CAPTIONS_LENGTH = 200_000;

/** The text of a WebVTT file with `\n` line breaks, or null when it isn't one, is empty or too long. */
export function cleanVtt(text: string): string | null {
  const vtt = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  return !vtt.includes(String.fromCharCode(0)) && /^WEBVTT(?:[ \t\n]|$)/.test(vtt) && vtt.includes('-->') && vtt.length <= MAX_CAPTIONS_LENGTH ? vtt : null;
}

export function parseTrailerCaptions(value: unknown): TrailerCaptions | null {
  const v = value as Partial<Record<keyof TrailerCaptions, unknown>> | null;
  if (!v || typeof v !== 'object' || typeof v.lang !== 'string' || !/^[a-z]{2,3}$/.test(v.lang) || typeof v.vtt !== 'string') return null;
  const vtt = cleanVtt(v.vtt);
  return vtt ? { lang: v.lang, vtt } : null;
}

/**
 * Read by themselves, since they can be long and only a course with a video file as trailer needs them.
 * `available` is false when the column is missing (the site is updated before its database).
 */
export async function fetchTrailerCaptions(courseId: string): Promise<{ captions: TrailerCaptions | null; available: boolean }> {
  const { data, error } = await supabase.from('courses').select('trailer_captions').eq('id', courseId).maybeSingle();
  if (error?.code === '42703' || error?.code === 'PGRST204') return { captions: null, available: false };
  if (error) throw error;
  return { captions: parseTrailerCaptions(data?.trailer_captions), available: true };
}

export const captionsToJson = (c: TrailerCaptions | null): Json => c && { lang: c.lang, vtt: c.vtt };
