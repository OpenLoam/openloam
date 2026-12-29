import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Presentation, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { StatusMessage } from '@/components/StatusMessage';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { deleteOwnInstructorPage, INSTRUCTOR_PAGE_KEYS, instructorPhotoUrl, OWN_INSTRUCTOR_PAGE_KEY } from '@/lib/instructorPages';
import { InstructorProfileView } from './InstructorProfileView';

/**
 * In the profile: what is saved on the person's instructor page, and a way to delete it. For everyone who
 * has a page, since someone who no longer is an instructor cannot open Admin. Nothing when there is no page.
 */
export function OwnInstructorPage({ userId }: { userId: string }) {
  const { t } = useTranslation('profil');
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { data: page } = useQuery({
    queryKey: [...OWN_INSTRUCTOR_PAGE_KEY, 'profile', userId],
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.from('instructor_pages').select('*').eq('user_id', userId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  if (!page) return null;

  const remove = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await deleteOwnInstructorPage(userId);
      toast.success(t('instructorPageDeleted'));
      await Promise.all(INSTRUCTOR_PAGE_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-card rounded-xl border border-border p-6 card-shadow mb-5">
      <div className="flex items-center gap-2 mb-2">
        <Presentation className="w-4 h-4 text-accent" aria-hidden="true" />
        <h2 className="font-semibold text-foreground text-base">{t('instructorPageTitle')}</h2>
      </div>
      <p className="text-sm text-muted-foreground mb-5">{t(page.is_public ? 'instructorPageOn' : 'instructorPageOff')}</p>
      <InstructorProfileView headingAs="h3" profile={page} photoUrl={instructorPhotoUrl(page.photo_path)} courseIds={[]} />
      {failed && <StatusMessage kind="error" className="text-sm mt-5">{t('instructorPageDeleteFailed')}</StatusMessage>}
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline" size="sm" disabled={busy} className="mt-5 border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive">
            {busy ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />}
            {t('instructorPageDelete')}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('instructorPageDeleteTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('instructorPageDeleteDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('deleteCancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>{t('instructorPageDelete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
