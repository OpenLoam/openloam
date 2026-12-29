import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ParticipantTable } from '@/components/admin/participants/ParticipantTable';
import type { Course } from '@/components/admin/types';

/**
 * The participants tab for an instructor: only own courses (`courses` is already filtered).
 * The table is shared with admin: name and email via get_my_participants (the instructor has no
 * read access to profiles), remove/restore, add and bulk actions. No
 * account deletion (admin-only).
 */
export function InstructorParticipants({ courses }: { courses: Course[] }) {
  const { t } = useTranslation('admin');
  const [courseId, setCourseId] = useState<string>(courses[0]?.id ?? '');
  const selected = courses.find((c) => c.id === courseId) ?? courses[0];

  if (!selected) {
    return <p className="text-sm text-muted-foreground py-8 text-center">{t('instructor.noCourses')}</p>;
  }

  return (
    <div className="space-y-3">
      {courses.length > 1 && (
        <select
          className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
          value={selected.id}
          onChange={(e) => setCourseId(e.target.value)}
          aria-label={t('users.modeCourse')}
        >
          {courses.map((c) => (
            <option key={c.id} value={c.id}>{c.title}</option>
          ))}
        </select>
      )}
      <ParticipantTable courseId={selected.id} courseTitle={selected.title} isAdmin={false} />
    </div>
  );
}
