import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ExternalLink, EyeOff, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useInstructors } from '@/hooks/useInstructors';
import { useLanguage } from '@/hooks/useLanguage';
import { ALL_INSTRUCTOR_PAGES_KEY, INSTRUCTOR_PAGE_KEYS, isMissingInstructorPages, type InstructorPageRow } from '@/lib/instructorPages';
import { route } from '@/lib/routes';

type Row = Pick<InstructorPageRow, 'user_id' | 'slug' | 'display_name' | 'is_public'>;

/** Admins: every instructor page. A page can be taken down here, but only its instructor can write in it or turn it on. */
export function InstructorPagesOverview() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [toHide, setToHide] = useState<Row | null>(null);
  const { data: instructorData } = useInstructors(true);
  const { data: pages = [], isLoading, error } = useQuery({
    queryKey: ALL_INSTRUCTOR_PAGES_KEY,
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await supabase.from('instructor_pages').select('user_id, slug, display_name, is_public').order('display_name');
      if (error) throw error;
      return data;
    },
  });

  // Someone who no longer has the role keeps the text, but the page is not shown (the database decides).
  const isActive = (id: string) => !instructorData || instructorData.instructors.some((p) => p.id === id);

  const hide = async (row: Row) => {
    setToHide(null);
    const { error } = await supabase.rpc('hide_instructor_page', { p_user: row.user_id });
    if (error) { toast.error(t('common.errorMsg', { msg: error.message })); return; }
    toast.success(t('instructorPage.hidden', { name: row.display_name }));
    for (const queryKey of INSTRUCTOR_PAGE_KEYS) void queryClient.invalidateQueries({ queryKey });
  };

  return (
    <section className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4">
      <div>
        <h2 className="font-semibold text-foreground mb-0.5">{t('instructorPage.allTitle')}</h2>
        <p className="text-sm text-muted-foreground">{t('instructorPage.allIntro')}</p>
      </div>
      {isLoading ? <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /> : error ? (
        <p className="text-sm text-destructive">
          {t(isMissingInstructorPages(error as { code?: string }) ? 'instructorPage.dbOutdated' : 'instructorPage.loadError')}
        </p>
      ) : pages.length === 0 ? <p className="text-sm text-muted-foreground">{t('instructorPage.none')}</p> : (
        <ul className="divide-y divide-border">
          {pages.map((row) => {
            const shown = row.is_public && isActive(row.user_id);
            return (
              <li key={row.user_id} className="py-3 flex flex-wrap items-center gap-3">
                <span className="font-medium text-foreground min-w-0 break-words">{row.display_name}</span>
                <Badge variant={shown ? 'default' : 'secondary'}>
                  {t(shown ? 'instructorPage.statusOn' : isActive(row.user_id) ? 'instructorPage.statusOff' : 'instructorPage.statusNoRole')}
                </Badge>
                {shown && (
                  <span className="ml-auto flex items-center gap-2">
                    <Button asChild size="sm" variant="ghost">
                      <a href={route('instructors', language, row.slug)} target="_blank" rel="noopener noreferrer">
                        <ExternalLink className="w-4 h-4 mr-1.5" aria-hidden="true" />{t('instructorPage.open')}
                      </a>
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setToHide(row)}>
                      <EyeOff className="w-4 h-4 mr-1.5" aria-hidden="true" />{t('instructorPage.hide')}
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <AlertDialog open={!!toHide} onOpenChange={(open) => { if (!open) setToHide(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('instructorPage.hideTitle', { name: toHide?.display_name })}</AlertDialogTitle>
            <AlertDialogDescription>{t('instructorPage.hideDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => toHide && void hide(toHide)}>{t('instructorPage.hide')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
