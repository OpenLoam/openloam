export type LessonForEdit = {
  id: string;
  module_id: string;
  title: string;
  content_type: string | null;
  video_url: string | null;
  content: string | null;
  content_html: string | null;
  is_free_preview: boolean | null;
  coaching_booking_url: string | null;
  webinar_starts_at: string | null;
  webinar_live_url: string | null;
  webinar_recorded_url: string | null;
  reflection_enabled: boolean | null;
  reflection_question: string | null;
  attachments: { name: string; url: string; size: number; mime: string }[] | null;
  discord_thread_enabled: boolean | null;
  discord_thread_id: string | null;
};
