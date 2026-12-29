import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { confirmLeave } from '@/lib/leaveGuard';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, CornerUpRight, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  addRedirect, deleteRedirect, listRedirects, validateRedirectInput, type BlogRedirect,
} from '@/lib/blogRedirects';

const SHOWN = 200;

/** Admin → Blogg: list, add and remove redirects from old addresses. */
export function BlogRedirectsButton() {
  const { t } = useTranslation('admin');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CornerUpRight className="w-4 h-4 mr-1.5" />
        {t('blog.redirects.button')}
      </Button>
      <Dialog open={open} onOpenChange={(o) => { if (o) setOpen(true); else confirmLeave(() => setOpen(false), 'redirects'); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('blog.redirects.title')}</DialogTitle>
            <DialogDescription>{t('blog.redirects.description')}</DialogDescription>
          </DialogHeader>
          {open && <RedirectsPanel />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RedirectsPanel() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  useUnsavedGuard(!!(from.trim() || to.trim()), 'redirects');
  const [formError, setFormError] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery({ queryKey: ['blog-redirects'], queryFn: listRedirects });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = data ?? [];
    return q ? rows.filter((r) => r.from_path.includes(q) || r.to_path.toLowerCase().includes(q)) : rows;
  }, [data, search]);

  const add = useMutation({
    mutationFn: async () => {
      const v = validateRedirectInput(from, to);
      if (v.ok === false) throw new FormError(t(`blog.redirects.errors.${v.error}`));
      await addRedirect(v.from, v.to);
    },
    onSuccess: async () => {
      setFrom('');
      setTo('');
      setFormError(null);
      toast.success(t('blog.redirects.added'));
      await queryClient.invalidateQueries({ queryKey: ['blog-redirects'] });
    },
    onError: (err: unknown) => {
      if (err instanceof FormError) return setFormError(err.message);
      const code = (err as { code?: string } | null)?.code;
      setFormError(code === '23505' ? t('blog.redirects.duplicate') : t('blog.redirects.saveFailed'));
    },
  });

  const remove = useMutation({
    mutationFn: (r: BlogRedirect) => deleteRedirect(r.id),
    onSuccess: async () => {
      toast.success(t('blog.redirects.deleted'));
      await queryClient.invalidateQueries({ queryKey: ['blog-redirects'] });
    },
    onError: () => toast.error(t('blog.redirects.saveFailed')),
  });

  return (
    <div className="space-y-4">
      <form
        className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="redirect-from">{t('blog.redirects.from')}</Label>
          <Input id="redirect-from" value={from} maxLength={2000} onChange={(e) => setFrom(e.target.value)} placeholder={t('blog.redirects.fromPlaceholder')} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="redirect-to">{t('blog.redirects.to')}</Label>
          <Input id="redirect-to" value={to} maxLength={500} onChange={(e) => setTo(e.target.value)} placeholder={t('blog.redirects.toPlaceholder')} />
        </div>
        <Button type="submit" disabled={add.isPending || !from.trim() || !to.trim()}>
          {add.isPending && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
          {t('blog.redirects.add')}
        </Button>
      </form>
      {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}

      {isLoading ? (
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      ) : isError ? (
        <p className="text-sm text-destructive">{t('blog.redirects.loadFailed')}</p>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">{t('blog.redirects.count', { count: data?.length ?? 0 })}</span>
            <Input
              className="max-w-[14rem]"
              aria-label={t('blog.redirects.search')}
              placeholder={t('blog.redirects.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('blog.redirects.empty')}</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto divide-y divide-border rounded-md border border-border">
              {filtered.slice(0, SHOWN).map((r) => (
                <li key={r.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <code className="truncate">{r.from_path}</code>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <code className="truncate">{r.to_path}</code>
                  {r.post_id && <span className="text-xs text-muted-foreground shrink-0">{t('blog.redirects.fromPost')}</span>}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto shrink-0"
                    aria-label={t('blog.redirects.delete')}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(r)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

class FormError extends Error {}
