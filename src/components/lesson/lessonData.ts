/** Shared by the lesson page and its edit dialog (loaded on its own). */
export type Attachment = { name: string; url: string; size: number; mime: string };

export type SidebarLesson = { id: string; title: string; video_url: string | null; content_type: string | null; completed: boolean };
export type SidebarModuleData = { id: string; title: string; available: boolean; availableAt: Date | null; lessons: SidebarLesson[] };

export type LessonData = {
  id: string;
  title: string;
  content_html: string | null;
  content: string | null;
  video_url: string | null;
  content_type: string | null;
  coaching_booking_url: string | null;
  /** Booking link for a prepaid coaching session (from the course's coaching_cal_url) */
  course_coaching_cal_url: string | null;
  /** True if the user bought the bundle package (course + coaching) */
  has_bundle: boolean;
  /** Admin or active instructor on the course: the whole course is visible and the lesson can be edited. */
  isStaff?: boolean;
  /** True when the lesson is shown as a preview (not enrolled, not admin) */
  isPreview: boolean;
  webinar_starts_at: string | null;
  webinar_live_url: string | null;
  webinar_recorded_url: string | null;
  reflection_enabled: boolean;
  reflection_question: string | null;
  discord_thread_id: string | null;
  module_id: string;
  course_id: string;
  attachments: Attachment[];
  module_title: string;
  course_slug: string;
  course_title: string;
  /** Also used for links chosen in the editor. */
  course_language: string;
  prev_id: string | null;
  next_id: string | null;
  completed: boolean;
  isCurrentModuleLocked: boolean;
  currentModuleAvailableAt: Date | null;
  sidebar_modules: SidebarModuleData[];
};

export function formatBytes(b: number) {
  return b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`;
}
