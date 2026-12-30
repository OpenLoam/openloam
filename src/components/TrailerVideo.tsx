import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchTrailerCaptions } from '@/lib/trailerCaptions';
import { languageName } from '@/lib/languages';

/** A trailer that is a video file, with its captions if it has any. */
export function TrailerVideo({ courseId, src, title, poster }: { courseId: string; src: string; title: string; poster?: string }) {
  const { data } = useQuery({
    queryKey: ['trailer-captions', courseId],
    queryFn: () => fetchTrailerCaptions(courseId),
    staleTime: 5 * 60 * 1000,
  });
  const captions = data?.captions;

  // An address of the page's own: a track from another site needs `crossorigin` on the video, and then a video
  // whose server doesn't allow that would stop playing.
  const [trackUrl, setTrackUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!captions) { setTrackUrl(null); return; }
    const url = URL.createObjectURL(new Blob([captions.vtt], { type: 'text/vtt' }));
    setTrackUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [captions]);

  return (
    <video src={src} aria-label={title} controls className="w-full h-full" poster={poster}>
      {captions && trackUrl && (
        <track key={trackUrl} kind="captions" src={trackUrl} srcLang={captions.lang} label={languageName(captions.lang)} default />
      )}
    </video>
  );
}
