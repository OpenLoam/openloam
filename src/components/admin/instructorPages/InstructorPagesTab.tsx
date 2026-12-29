import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { isMissingInstructorPages, OWN_INSTRUCTOR_PAGE_KEY, type InstructorPageRow } from '@/lib/instructorPages';
import { InstructorPageForm } from './InstructorPageForm';
import { InstructorPagesOverview } from './InstructorPagesOverview';

export type OwnPage = { page: InstructorPageRow | null; name: string };

/**
 * Admin → Instructor pages: instructors write and turn on their own page, admins see which pages there
 * are and can take one down. An admin who is also an instructor gets both.
 */
export function InstructorPagesTab() {
  const { t } = useTranslation('admin');
  const { user, isAdmin, isInstructor } = useAuth();
  const own = useQuery({
    queryKey: [...OWN_INSTRUCTOR_PAGE_KEY, user?.id],
    enabled: !!user && isInstructor,
    queryFn: async () => {
      const [page, profile] = await Promise.all([
        supabase.from('instructor_pages').select('*').eq('user_id', user!.id).maybeSingle(),
        supabase.from('profiles').select('name').eq('id', user!.id).maybeSingle(),
      ]);
      if (page.error) throw page.error;
      return { page: page.data, name: profile.data?.name ?? '' } satisfies OwnPage;
    },
  });

  // Vercel deploys before the manual migration.
  const missing = isMissingInstructorPages(own.error as { code?: string } | null);

  return (
    <div className="space-y-8">
      {isInstructor && (own.data
        ? <InstructorPageForm key={user!.id} userId={user!.id} page={own.data.page} name={own.data.name} />
        : own.error
          ? <p className="text-sm text-destructive">{t(missing ? 'instructorPage.dbOutdated' : 'instructorPage.loadError')}</p>
          : <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />)}
      {isAdmin && <InstructorPagesOverview />}
    </div>
  );
}
