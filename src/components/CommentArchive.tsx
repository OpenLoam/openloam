import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Loader2 } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { formatDate } from '@/lib/formatDate';
import {
  COMMENT_ARCHIVE_QUERY_KEY, COMMENT_ARCHIVE_SETTING_QUERY_KEY, commentThreads, fetchArchiveRows,
  fetchArchiveStart, fetchCommentArchiveSetting, OPEN_UP_TO, rowToComment, type ArchivedComment,
} from '@/lib/blogCommentArchive';

/**
 * Read-only comments from the previous blog, under a post. Draws nothing without
 * comments, on an error (the migration has not been run) or when the archive is switched off for the
 * site. A long archive is fetched only when the visitor opens it. Visitors get no rows then (RLS); admin does, so for admin the setting is read here.
 */
export function CommentArchive({ postId, isAdmin }: { postId: string; isAdmin: boolean }) {
  const { t } = useTranslation('blogg');
  const listId = useId();
  const [open, setOpen] = useState(false);
  const { data: start } = useQuery({
    queryKey: [...COMMENT_ARCHIVE_QUERY_KEY, 'start', postId, isAdmin],
    queryFn: () => fetchArchiveStart(postId),
    retry: false,
  });
  const total = start?.total ?? 0;
  const collapsible = total > OPEN_UP_TO;
  const all = useQuery({
    queryKey: [...COMMENT_ARCHIVE_QUERY_KEY, 'full', postId, isAdmin],
    queryFn: async () => (await fetchArchiveRows(postId)).map(rowToComment),
    enabled: collapsible && open,
    retry: false,
  });
  const { data: setting } = useQuery({
    queryKey: COMMENT_ARCHIVE_SETTING_QUERY_KEY,
    queryFn: fetchCommentArchiveSetting,
    enabled: isAdmin,
  });
  if (!start || total === 0 || (isAdmin && !setting?.enabled)) return null;

  const shown = !collapsible || open;
  const comments = collapsible ? all.data : start.comments;
  return (
    <section className="mt-10 pt-8 border-t border-border" aria-labelledby={`${listId}-title`}>
      <h2 id={`${listId}-title`} className="font-display text-xl font-semibold text-foreground">{t('commentArchive.title')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('commentArchive.intro')}</p>
      {collapsible && (
        <button
          type="button"
          aria-expanded={shown}
          aria-controls={listId}
          onClick={() => setOpen(!shown)}
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-foreground underline-offset-4 hover:underline"
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${shown ? 'rotate-180' : ''}`} aria-hidden />
          {shown ? t('commentArchive.hide') : t('commentArchive.show', { count: total })}
        </button>
      )}
      <div id={listId} hidden={!shown} className="mt-6">
        {shown && !comments && (all.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {t('commentArchive.loadFailed')}{' '}
            <button type="button" className="underline underline-offset-4" onClick={() => all.refetch()}>{t('commentArchive.retry')}</button>
          </p>
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
            {t('commentArchive.loading')}
          </p>
        ))}
        {shown && comments && <Threads comments={comments} />}
      </div>
    </section>
  );
}

function Threads({ comments }: { comments: ArchivedComment[] }) {
  return (
    <ul className="space-y-6">
      {commentThreads(comments).map((thread) => (
        <li key={thread.id}>
          <Comment comment={thread} />
          {thread.replies.length > 0 && (
            <ul className="mt-4 space-y-4 border-l-2 border-border pl-4">
              {thread.replies.map((reply) => <li key={reply.id}><Comment comment={reply} /></li>)}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

function Comment({ comment }: { comment: ArchivedComment }) {
  const { t } = useTranslation('blogg');
  const { language } = useLanguage();
  return (
    <>
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{t(`commentArchive.role.${comment.role}`)}</span>
        {comment.postedAt && <> · <time dateTime={comment.postedAt}>{formatDate(new Date(comment.postedAt), language)}</time></>}
      </p>
      {/* Plain text: React escapes it, and links in it are not made clickable. */}
      <p className="mt-1 whitespace-pre-line break-words text-foreground">{comment.body}</p>
    </>
  );
}
