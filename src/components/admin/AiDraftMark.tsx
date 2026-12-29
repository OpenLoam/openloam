import { useTranslation } from 'react-i18next';
import { AlertTriangle, Sparkles, Video } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { AiDraft } from '@/lib/aiDrafts';
import { mayBePaidMaterial, parseVideoAddress, videoAddress } from '@/lib/videoAddress';
import { embedProviderFor, toEmbedUrl } from '@/lib/videoEmbed';

/** In a list: this draft was written by an AI assistant. Only for drafts; a published text is a person's decision. */
export function AiDraftBadge({ draft }: { draft: AiDraft | undefined }) {
  const { t } = useTranslation('admin');
  if (!draft) return null;
  return (
    <Badge variant="outline" className="text-xs shrink-0 gap-1 border-primary text-foreground">
      <Sparkles className="w-3 h-3" aria-hidden="true" />{t(draft.edited ? 'aiDrafts.badgeEdited' : 'aiDrafts.badge')}
    </Badge>
  );
}

/** In an editor: what to think of before the draft is published. */
export function AiDraftNotice({ draft }: { draft: AiDraft | undefined }) {
  const { t } = useTranslation('admin');
  if (!draft) return null;
  return (
    <p className="flex items-start gap-2 rounded-lg border border-primary bg-muted p-3 text-sm">
      <Sparkles className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
      <span>{t('aiDrafts.notice')} {t(draft.edited ? 'aiDrafts.noticeEdited' : 'aiDrafts.noticeUntouched')}</span>
    </p>
  );
}

/**
 * In an editor: which films the draft holds, so that the person who publishes has seen them. `films` = the
 * addresses in the form right now, or with `proposal` those that a proposed change adds. A film from Bunny or with a private Vimeo code may come from a paid course.
 */
export function AiDraftFilms({ films, proposal = false }: { films: string[]; proposal?: boolean }) {
  const { t } = useTranslation('admin');
  const found = [...new Set(films.map((f) => f.trim()).filter(Boolean))].map((address) => {
    // A person may have pasted the film in another form, such as embed code.
    const embed = toEmbedUrl(address);
    const film = parseVideoAddress(address) ?? parseVideoAddress(embed);
    return {
      address: film ? videoAddress(film) : address,
      link: !!film,
      service: embedProviderFor(embed)?.label ?? t('aiDrafts.filmUnknown'),
      warn: !!film && mayBePaidMaterial(film),
    };
  });
  if (!found.length) return null;
  return (
    <div className="space-y-2 rounded-lg border border-primary bg-muted p-3 text-sm">
      <p className="flex items-start gap-2 font-medium">
        <Video className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
        <span>{t(proposal ? 'aiProposals.films' : 'aiDrafts.films', { count: found.length })}</span>
      </p>
      <ul className="list-disc space-y-1 pl-10">
        {found.map((f) => (
          <li key={f.address} className="break-all">
            {f.service}: {f.link ? <a href={f.address} target="_blank" rel="noopener noreferrer" className="underline">{f.address}</a> : f.address}
          </li>
        ))}
      </ul>
      {found.some((f) => f.warn) && (
        <p className="flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{t('aiDrafts.filmsMayBePaid')}</span>
        </p>
      )}
    </div>
  );
}

/** Above a list when the marks could not be fetched, so that nobody takes an unmarked draft for a person's. */
export function AiDraftsFailed({ failed }: { failed: boolean }) {
  const { t } = useTranslation('admin');
  return failed ? <p role="alert" className="text-sm text-destructive">{t('aiDrafts.failed')}</p> : null;
}
