import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { UserRoundPlus } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { cohortDisplayName } from '@/lib/cohorts';
import { Button } from '@/components/ui/button';
import { AddParticipantsDialog } from '@/components/admin/AddParticipantsDialog';
import { PARTICIPANT_QUERY_KEYS } from './queryKeys';

/**
 * Shortcut to "Add participants" from a course row under Admin → Courses, so the dialog
 * does not have to be found via Users → Course → the course. The course's cohorts are fetched
 * only once the dialog is opened, with the same query key as the participant table.
 */
export function AddParticipantsButton({ courseId, courseTitle }: { courseId: string; courseTitle: string }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const { data: cohorts = [] } = useQuery({
    queryKey: ['course-participants', courseId, 'cohorts'],
    enabled: open,
    queryFn: async () => {
      const { data } = await supabase.from('cohorts').select('id, name, start_date, self_paced')
        .eq('course_id', courseId).order('start_date', { ascending: false });
      return data ?? [];
    },
  });

  const label = t('addParticipants.forCourse', { title: courseTitle });
  return (
    <>
      <Button variant="ghost" size="sm" title={label} aria-label={label} onClick={() => setOpen(true)}>
        <UserRoundPlus className="w-3.5 h-3.5" />
      </Button>
      <AddParticipantsDialog
        open={open}
        cohorts={cohorts.map((ch) => ({ id: ch.id, label: cohortDisplayName(ch, t('cohorts.selfPaced')) }))}
        onClose={() => setOpen(false)}
        onDone={() => {
          for (const key of PARTICIPANT_QUERY_KEYS) queryClient.invalidateQueries({ queryKey: [key] });
        }}
      />
    </>
  );
}
