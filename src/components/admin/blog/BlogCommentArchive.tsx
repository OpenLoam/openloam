import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2, MessagesSquare, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useLanguage } from '@/hooks/useLanguage';
import { formatDateShort } from '@/lib/formatDate';
import {
  COMMENT_ARCHIVE_QUERY_KEY, COMMENT_ARCHIVE_SETTING_QUERY_KEY, deleteArchivedComment, fetchCommentArchiveSetting,
  isMissingTable, saveCommentArchiveSetting, searchArchive, type FoundComment,
} from '@/lib/blogCommentArchive';

/** Admin → Blog: comments from the previous blog: the switch for the site, search and delete. */
export function BlogCommentArchiveButton() {
  const { t } = useTranslation('admin');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <MessagesSquare className="w-4 h-4 mr-1.5" />
        {t('blog.commentArchive.button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('blog.commentArchive.title')}</DialogTitle>
            <DialogDescription>{t('blog.commentArchive.description')}</DialogDescription>
          </DialogHeader>
          {open && (
            <div className="space-y-4">
              <SiteSwitch />
              <ArchivedCommentList />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function SiteSwitch() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: COMMENT_ARCHIVE_SETTING_QUERY_KEY, queryFn: fetchCommentArchiveSetting });
  const save = useMutation({
    mutationFn: saveCommentArchiveSetting,
    onSuccess: (_, enabled) => {
      queryClient.setQueryData(COMMENT_ARCHIVE_SETTING_QUERY_KEY, { v: 1, enabled });
      toast.success(t(enabled ? 'blog.commentArchive.siteOn' : 'blog.commentArchive.siteOff'));
    },
    onError: (e: Error) => toast.error(t('common.saveFailed', { msg: e.message })),
  });
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id="comment-archive-site"
        checked={data?.enabled ?? true}
        disabled={!data || save.isPending}
        onCheckedChange={(v) => save.mutate(v === true)}
      />
      <div>
        <Label htmlFor="comment-archive-site" className="cursor-pointer">{t('blog.commentArchive.siteLabel')}</Label>
        <p className="text-xs text-muted-foreground">{t('blog.commentArchive.siteHint')}</p>
      </div>
    </div>
  );
}

/** Search and delete, in the whole blog or in one post. */
export function ArchivedCommentList({ postId }: { postId?: string }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [toDelete, setToDelete] = useState<FoundComment | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, isLoading, error } = useQuery({
    queryKey: [...COMMENT_ARCHIVE_QUERY_KEY, 'admin', postId ?? 'all', term],
    queryFn: () => searchArchive(term, postId),
    retry: false,
  });
  const remove = useMutation({
    mutationFn: deleteArchivedComment,
    onSuccess: async () => {
      toast.success(t('blog.commentArchive.deleted'));
      await queryClient.invalidateQueries({ queryKey: COMMENT_ARCHIVE_QUERY_KEY });
    },
    onError: () => toast.error(t('blog.commentArchive.deleteFailed')),
  });

  if (error) {
    return (
      <p className="text-sm text-destructive">
        {t(isMissingTable(error) ? 'blog.commentArchive.dbOutdated' : 'blog.commentArchive.loadFailed')}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={searchId} className="sr-only">{t('blog.commentArchive.search')}</Label>
      <Input id={searchId} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('blog.commentArchive.search')} />
      {isLoading || !data ? (
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      ) : data.total === 0 ? (
        <p className="text-sm text-muted-foreground">{t(term ? 'blog.commentArchive.noHits' : 'blog.commentArchive.empty')}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t('blog.commentArchive.count', { count: data.total })}
            {data.total > data.comments.length && ` ${t('blog.commentArchive.limited', { count: data.comments.length })}`}
          </p>
          <ul className="max-h-80 overflow-y-auto divide-y divide-border rounded-md border border-border">
            {data.comments.map((c) => (
              <li key={c.id} className="flex items-start gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">
                    {[
                      t(`blog.commentArchive.role.${c.role}`),
                      c.postedAt && formatDateShort(new Date(c.postedAt), language),
                      !postId && c.postTitle,
                    ].filter(Boolean).join(' · ')}
                  </p>
                  <p className="whitespace-pre-line break-words">{c.body}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="shrink-0"
                  aria-label={t('blog.commentArchive.delete')}
                  disabled={remove.isPending}
                  onClick={() => setToDelete(c)}
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <AlertDialog open={toDelete !== null} onOpenChange={(o) => { if (!o) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('blog.commentArchive.deleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('blog.commentArchive.deleteDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="max-h-40 overflow-y-auto whitespace-pre-line break-words text-sm">{toDelete?.body}</p>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (toDelete) remove.mutate(toDelete.id); setToDelete(null); }}>
              {t('blog.commentArchive.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
