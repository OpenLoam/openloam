import React, { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, FileDown, Loader2, MessageSquare, Paperclip, Trash2, Upload as UploadIcon } from 'lucide-react';
import '@/i18n/adminTexts';
import { imageUploadErrorKey, prepareImage } from '@/lib/prepareImage';
import { MEDIA_UPLOAD_OPTIONS, mediaUploadPrefix } from '@/lib/mediaFolders';
import { useAuth } from '@/hooks/useAuth';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { RichTextEditor } from '@/components/RichTextEditor';
import { QuizBuilder, type QuizQuestion } from '@/components/QuizBuilder';
import { formatBytes, type Attachment, type LessonData } from './lessonData';

export function EditLessonDialog({
  open, onClose, lesson, onSaved,
}: {
  open: boolean;
  onClose: () => void;
  lesson: LessonData;
  onSaved: () => void;
}) {
  const { t } = useTranslation('admin');
  const auth = useAuth();
  const [title, setTitle] = useState(lesson.title);
  const [videoUrl, setVideoUrl] = useState(lesson.video_url ?? '');
  const [content, setContent] = useState(lesson.content_html ?? '');
  const [coachingUrl, setCoachingUrl] = useState(lesson.coaching_booking_url ?? '');
  const [webinarStartsAt, setWebinarStartsAt] = useState(
    lesson.webinar_starts_at ? new Date(lesson.webinar_starts_at).toISOString().slice(0, 16) : ''
  );
  const [webinarLiveUrl, setWebinarLiveUrl] = useState(lesson.webinar_live_url ?? '');
  const [webinarRecordedUrl, setWebinarRecordedUrl] = useState(lesson.webinar_recorded_url ?? '');
  const [reflectionEnabled, setReflectionEnabled] = useState(lesson.reflection_enabled);
  const [reflectionQuestion, setReflectionQuestion] = useState(lesson.reflection_question ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>(() => {
    if (lesson.content_type === 'quiz' && lesson.content) {
      try { return JSON.parse(lesson.content)?.questions ?? []; } catch { return []; }
    }
    return [];
  });
  const [attachments, setAttachments] = useState<Attachment[]>(lesson.attachments ?? []);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const attachFileRef = useRef<HTMLInputElement>(null);
  const ct = lesson.content_type;
  const { guard } = useUnsavedForm({
    title, videoUrl, content, coachingUrl, webinarStartsAt, webinarLiveUrl, webinarRecordedUrl, reflectionEnabled,
    reflectionQuestion, quizQuestions, attachments,
  }, { open });

  const handleAttachUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAttachment(true);
    let clean: File;
    try {
      clean = await prepareImage(file);
    } catch (err) {
      setError(t(imageUploadErrorKey(err, file), { name: file.name }));
      setUploadingAttachment(false);
      if (attachFileRef.current) attachFileRef.current.value = '';
      return;
    }
    const safeName = clean.name.replace(/[^a-zA-Z0-9._\- ]/g, '_');
    // Instructors may only upload inside their own media folder (RLS); admin is unchanged
    const uniqueName = `${mediaUploadPrefix({ isAdmin: auth.isAdmin, userId: auth.user?.id ?? null })}attachments/${Date.now()}-${safeName}`;
    const { error: upErr } = await supabase.storage.from('media').upload(uniqueName, clean, MEDIA_UPLOAD_OPTIONS);
    if (upErr) {
      setError(t('media.uploadFailed', { name: clean.name, msg: upErr.message }));
    } else {
      const url = supabase.storage.from('media').getPublicUrl(uniqueName).data.publicUrl;
      setAttachments(prev => [...prev, { name: clean.name, url, size: clean.size, mime: clean.type }]);
    }
    setUploadingAttachment(false);
    if (attachFileRef.current) attachFileRef.current.value = '';
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    const { error: err } = await supabase
      .from('lessons')
      .update({
        title: title.trim(),
        video_url: ct === 'video' ? videoUrl.trim() || null : null,
        content_html: ct !== 'quiz' ? content.trim() || null : null,
        content: ct === 'quiz'
          ? (quizQuestions.length > 0 ? JSON.stringify({ questions: quizQuestions }) : null)
          : content.trim() || null,
        coaching_booking_url: ct === 'coaching' ? coachingUrl.trim() || null : null,
        webinar_starts_at: ct === 'webinar' && webinarStartsAt ? new Date(webinarStartsAt).toISOString() : null,
        webinar_live_url: ct === 'webinar' ? webinarLiveUrl.trim() || null : null,
        webinar_recorded_url: ct === 'webinar' ? webinarRecordedUrl.trim() || null : null,
        reflection_enabled: reflectionEnabled,
        reflection_question: reflectionEnabled ? reflectionQuestion.trim() || null : null,
      })
      .eq('id', lesson.id);
    if (err) { setSaving(false); setError(err.message); return; }
    // Save attachments in a separate update — ignore errors if the column has not been added yet
    await supabase.from('lessons')
      .update({ attachments: attachments.length > 0 ? attachments : [] })
      .eq('id', lesson.id);
    setSaving(false);
    onSaved();
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={() => guard(onClose)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">{t('lesson.edit')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {error && (
            <div className="bg-destructive/10 text-destructive text-sm rounded-lg px-4 py-3 border border-destructive/20 whitespace-pre-line">
              {error}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="edit-lesson-title-label">{t('lesson.titleLabel')}</Label>
            <Input id="edit-lesson-title-label" value={title} onChange={e => setTitle(e.target.value)} />
          </div>

          {ct === 'video' && (
            <div className="space-y-1.5">
              <Label htmlFor="edit-lesson-video-label">{t('lesson.videoLabel')}</Label>
              <Textarea id="edit-lesson-video-label" value={videoUrl} onChange={e => setVideoUrl(e.target.value)} rows={3} placeholder='<iframe src="https://player.vimeo.com/...">' />
            </div>
          )}

          {ct === 'coaching' && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="edit-lesson-booking-link">{t('lesson.bookingLink')}</Label>
                <Input id="edit-lesson-booking-link" value={coachingUrl} onChange={e => setCoachingUrl(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label id="edit-lesson-description">{t('common.description')}</Label>
                <RichTextEditor labelledBy="edit-lesson-description" linkLanguage={lesson.course_language ?? undefined} content={content} onChange={setContent} />
              </div>
            </>
          )}

          {ct === 'webinar' && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="edit-lesson-date-time">{t('lesson.dateTime')}</Label>
                <Input id="edit-lesson-date-time" type="datetime-local" value={webinarStartsAt} onChange={e => setWebinarStartsAt(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label id="edit-lesson-webinar-details">{t('lesson.webinarDetails')}</Label>
                <RichTextEditor labelledBy="edit-lesson-webinar-details" linkLanguage={lesson.course_language ?? undefined} content={content} onChange={setContent} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-lesson-live-link">{t('lesson.liveLink')}</Label>
                <Input id="edit-lesson-live-link" value={webinarLiveUrl} onChange={e => setWebinarLiveUrl(e.target.value)} placeholder="https://zoom.us/j/..." />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-lesson-recording-after">{t('lesson.recordingAfter')}</Label>
                <Textarea id="edit-lesson-recording-after" value={webinarRecordedUrl} onChange={e => setWebinarRecordedUrl(e.target.value)} rows={3} placeholder='<iframe src="https://player.vimeo.com/...">' />
              </div>
            </>
          )}

          {(ct === 'text' || !ct) && (
            <div className="space-y-1.5">
              <Label id="edit-lesson-text-content">{t('lesson.textContent')}</Label>
              <RichTextEditor labelledBy="edit-lesson-text-content" linkLanguage={lesson.course_language ?? undefined} content={content} onChange={setContent} />
            </div>
          )}

          {ct === 'quiz' && (
            <div className="space-y-1.5">
              <p className="text-sm font-medium leading-none">{t('lesson.questions')}</p>
              <QuizBuilder questions={quizQuestions} onChange={setQuizQuestions} />
            </div>
          )}

          {/* Attachments */}
          <div className="border-t border-border pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium leading-none flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-muted-foreground" />
                {t('lesson.attachments')}
              </p>
              <Button
                type="button" variant="outline" size="sm"
                className="gap-1.5 h-7 text-xs"
                onClick={() => attachFileRef.current?.click()}
                disabled={uploadingAttachment}
              >
                {uploadingAttachment ? <Loader2 className="w-3 h-3 animate-spin" /> : <UploadIcon className="w-3 h-3" />}
                {t('lesson.addFile')}
              </Button>
              <input ref={attachFileRef} type="file" className="hidden" onChange={handleAttachUpload} />
            </div>
            <p className="text-xs text-muted-foreground">{t('lesson.attachmentsPublic')}</p>
            {attachments.length === 0 && (
              <p className="text-xs text-muted-foreground">{t('lesson.noAttachmentsShort')}</p>
            )}
            {attachments.map(f => (
              <div key={f.url} className="flex items-center gap-2 px-3 py-2 bg-muted rounded-lg text-sm">
                <FileDown className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                <span className="flex-1 truncate">{f.name}</span>
                <span className="text-xs text-muted-foreground">{formatBytes(f.size)}</span>
                <Button
                  aria-label={`${t('common.remove')}: ${f.name}`} title={t('common.remove')}
                  type="button" variant="ghost" size="sm"
                  className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                  onClick={() => setAttachments(attachments.filter(a => a.url !== f.url))}
                >
                  <Trash2 className="w-3 h-3" />
                </Button>
              </div>
            ))}
          </div>

          {/* Reflection question */}
          <div className="border-t border-border pt-4 space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="edit-reflection-enabled"
                checked={reflectionEnabled}
                onChange={e => setReflectionEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-border accent-accent cursor-pointer"
              />
              <Label htmlFor="edit-reflection-enabled" className="cursor-pointer flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-muted-foreground" />
                {t('lesson.reflectionEnable')}
              </Label>
            </div>
            {reflectionEnabled && (
              <div className="space-y-1.5 pl-6">
                <Label htmlFor="edit-lesson-reflection-question">{t('lesson.reflectionQuestion')}</Label>
                <Textarea
                  id="edit-lesson-reflection-question"
                  value={reflectionQuestion}
                  onChange={e => setReflectionQuestion(e.target.value)}
                  placeholder={t('lesson.reflectionPlaceholder')}
                  rows={2}
                />
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => guard(onClose)}>{t('common.cancel')}</Button>
          <Button onClick={handleSave} disabled={saving || !title.trim()}>
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
