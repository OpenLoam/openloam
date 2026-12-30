import type { Tables } from '@/integrations/supabase/types';

/** Course with modules and counters, as Admin fetches it via fetchAdminCourses. */
export type Course = Omit<Tables<'courses'>, 'trailer_captions'> & {
  modules: (Tables<'modules'> & { lesson_count: number; preview_count: number })[];
  enrollment_count: number;
  /** Company price excl. tax in cents/öre. Missing from the generated types until they are regenerated; null = no own price. */
  price_company_cents?: number | null;
  /** Course certificates. Missing from the generated types until they are regenerated. */
  certificate_mode?: string;
};
