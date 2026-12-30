import { imageUploadErrorKey, prepareImage } from '@/lib/prepareImage';
import React, { useState, useEffect, useRef } from 'react';
import { RichTextEditor } from '@/components/RichTextEditor';
import { QuizBuilder } from '@/components/QuizBuilder';
import type { QuizQuestion } from '@/components/QuizBuilder';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Trash2, Eye, Check, Loader2, MessageSquare, Paperclip, Upload as UploadIcon, FileDown } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { siteConfig } from '@/config/site';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { MEDIA_UPLOAD_OPTIONS, mediaUploadPrefix } from '@/lib/mediaFolders';
import type { LessonForEdit } from './types';

export function LessonDialog({
  open, onClose, moduleId, nextPosition, editingLesson,
}: {
  open: boolean;
  onClose: () => void;
  moduleId: string | null;
  nextPosition: number;
  editingLesson?: LessonForEdit | null;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [contentType, setContentType] = useState<'video' | 'text' | 'quiz' | 'coaching' | 'webinar'>('text');
  const [videoUrl, setVideoUrl] = useState('');
  const [content, setContent] = useState('');
  const [coachingUrl, setCoachingUrl] = useState(siteConfig.bookingUrl);
  const [webinarStartsAt, setWebinarStartsAt] = useState('');
  const [webinarLiveUrl, setWebinarLiveUrl] = useState('');
  const [webinarRecordedUrl, setWebinarRecordedUrl] = useState('');
  const [reflectionEnabled, setReflectionEnabled] = useState(false);
  const [reflectionQuestion, setReflectionQuestion] = useState('');
  // The Discord thread is controlled by admin (the protect_lesson_discord_columns trigger).
  const { isAdmin, user } = useAuth();
  const [discordThreadEnabled, setDiscordThreadEnabled] = useState(false);
  const [isFreePreview, setIsFreePreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [attachments, setAttachments] = useState<{ name: string; url: string; size: number; mime: string }[]>([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const attachFileRef = useRef<HTMLInputElement>(null);

  const { guard, loaded } = useUnsavedForm({
    title, contentType, videoUrl, content, coachingUrl, webinarStartsAt, webinarLiveUrl, webinarRecordedUrl,
    reflectionEnabled, reflectionQuestion, discordThreadEnabled, isFreePreview, quizQuestions, attachments,
  }, { open });

  // Pre-fill form when editing an existing lesson
  useEffect(() => {
    if (!open) return;
    if (editingLesson) {
      const ct = (editingLesson.content_type as typeof contentType) ?? 'text';
      setTitle(editingLesson.title);
      setContentType(ct);
      setVideoUrl(editingLesson.video_url ?? '');
      if (ct === 'quiz') {
        try {
          const parsed = JSON.parse(editingLesson.content ?? '{}');
          setQuizQuestions(parsed.questions ?? []);
        } catch { setQuizQuestions([]); }
        setContent('');
      } else {
        setContent(editingLesson.content_html ?? editingLesson.content ?? '');
        setQuizQuestions([]);
      }
      setCoachingUrl(editingLesson.coaching_booking_url ?? siteConfig.bookingUrl);
      setWebinarStartsAt(editingLesson.webinar_starts_at ? editingLesson.webinar_starts_at.substring(0, 16) : '');
      setWebinarLiveUrl(editingLesson.webinar_live_url ?? '');
      setWebinarRecordedUrl(editingLesson.webinar_recorded_url ?? '');
      setReflectionEnabled(editingLesson.reflection_enabled ?? false);
      setReflectionQuestion(editingLesson.reflection_question ?? '');
      setDiscordThreadEnabled(editingLesson.discord_thread_enabled ?? false);
      setIsFreePreview(editingLesson.is_free_preview ?? false);
      setAttachments((editingLesson.attachments as typeof attachments) ?? []);
      setError('');
    } else {
      setTitle(''); setVideoUrl(''); setContent('');
      setContentType('text');
      setCoachingUrl(siteConfig.bookingUrl);
      setWebinarStartsAt(''); setWebinarLiveUrl(''); setWebinarRecordedUrl('');
      setReflectionEnabled(false); setReflectionQuestion('');
      setDiscordThreadEnabled(false);
      setIsFreePreview(false);
      setQuizQuestions([]); setAttachments([]);
      setError('');
    }
    loaded();
  }, [editingLesson, open, loaded]);

  const formatBytes = (b: number) =>
    b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`;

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
    const uniqueName = `${mediaUploadPrefix({ isAdmin, userId: user?.id ?? null })}attachments/${Date.now()}-${safeName}`;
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
    if (!title.trim() || (!moduleId && !editingLesson)) return;
    setSaving(true);
    setError('');

    const lessonFields = {
      title: title.trim(),
      content_type: contentType,
      video_url: contentType === 'video' ? videoUrl.trim() || null : null,
      content_html: ['text', 'coaching', 'webinar'].includes(contentType) ? content.trim() || null : null,
      content: contentType === 'quiz'
        ? (quizQuestions.length > 0 ? JSON.stringify({ questions: quizQuestions }) : null)
        : ['text', 'coaching', 'webinar'].includes(contentType) ? content.trim() || null : null,
      coaching_booking_url: contentType === 'coaching' ? coachingUrl.trim() || null : null,
      webinar_starts_at: contentType === 'webinar' && webinarStartsAt ? new Date(webinarStartsAt).toISOString() : null,
      webinar_live_url: contentType === 'webinar' ? webinarLiveUrl.trim() || null : null,
      webinar_recorded_url: contentType === 'webinar' ? webinarRecordedUrl.trim() || null : null,
      reflection_enabled: reflectionEnabled,
      reflection_question: reflectionEnabled ? reflectionQuestion.trim() || null : null,
      ...(isAdmin ? { discord_thread_enabled: discordThreadEnabled } : {}),
      is_free_preview: isFreePreview,
    };

    if (editingLesson) {
      // Update existing lesson
      const { error: err } = await supabase.from('lessons')
        .update({ ...lessonFields, attachments: attachments.length > 0 ? attachments : null })
        .eq('id', editingLesson.id);
      if (err) { setSaving(false); setError(err.message); return; }
      setSaving(false);
      queryClient.invalidateQueries({ queryKey: ['admin-lessons', editingLesson.module_id] });
      queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
    } else {
      // Create new lesson
      const slug = title.toLowerCase()
        .replace(/å/g, 'a').replace(/ä/g, 'a').replace(/ö/g, 'o')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const { data: newLesson, error: err } = await supabase.from('lessons').insert({
        module_id: moduleId,
        slug: `${slug}-${Date.now()}`,
        position: nextPosition,
        ...lessonFields,
      }).select('id').single();
      if (err) { setSaving(false); setError(err.message); return; }
      // Save attachments in a separate update — ignore errors if the column has not been added yet
      if (newLesson?.id && attachments.length > 0) {
        await supabase.from('lessons')
          .update({ attachments })
          .eq('id', newLesson.id);
      }
      setSaving(false);
      queryClient.invalidateQueries({ queryKey: ['admin-lessons', moduleId] });
      queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
    }
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={() => guard(onClose)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">{editingLesson ? t('lesson.edit') : t('module.newLesson')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {error && (
            <div className="bg-destructive/10 text-destructive text-sm rounded-lg px-4 py-3 border border-destructive/20 whitespace-pre-line">
              {error}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="lesson-title">{t('lesson.title')}</Label>
            <Input id="lesson-title" value={title} onChange={e => setTitle(e.target.value)} placeholder={t('lesson.titlePlaceholder')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lesson-content-type">{t('lesson.contentType')}</Label>
            <select
              id="lesson-content-type"
              className="w-full border border-input rounded-lg px-3 py-2 text-sm bg-background text-foreground"
              value={contentType}
              onChange={e => setContentType(e.target.value as typeof contentType)}
            >
              <option value="text">📄 {t('lesson.typeNames.text')}</option>
              <option value="video">🎬 {t('lesson.typeNames.video')}</option>
              <option value="quiz">❓ {t('lesson.typeNames.quiz')}</option>
              <option value="coaching">📅 {t('lesson.typeCoaching')}</option>
              <option value="webinar">🖥️ {t('lesson.typeWebinar')}</option>
            </select>
          </div>

          {contentType === 'video' && (
            <div className="space-y-1.5">
              <Label htmlFor="lesson-video-label">{t('lesson.videoLabel')}</Label>
              <Textarea id="lesson-video-label" value={videoUrl} onChange={e => setVideoUrl(e.target.value)} rows={3} placeholder='<iframe src="https://player.vimeo.com/...">' />
            </div>
          )}

          {contentType === 'text' && (
            <div className="space-y-1.5">
              <Label id="lesson-content">{t('lesson.content')}</Label>
              <RichTextEditor labelledBy="lesson-content" content={content} onChange={setContent} placeholder={t('lesson.contentPlaceholder')} />
            </div>
          )}

          {contentType === 'quiz' && (
            <div className="space-y-1.5">
              <p className="text-sm font-medium leading-none">{t('lesson.questions')}</p>
              <QuizBuilder questions={quizQuestions} onChange={setQuizQuestions} />
            </div>
          )}

          {contentType === 'coaching' && (
            <div className="space-y-4">
              <div className="p-4 bg-accent/5 border border-accent/20 rounded-lg text-sm text-muted-foreground">
                {t('lesson.coachingInfo')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lesson-booking-link">{t('lesson.bookingLink')}</Label>
                <Input id="lesson-booking-link" value={coachingUrl} onChange={e => setCoachingUrl(e.target.value)} placeholder="https://cal.com/..." />
              </div>
              <div className="space-y-1.5">
                <Label id="lesson-description-optional">{t('lesson.descriptionOptional')}</Label>
                <RichTextEditor labelledBy="lesson-description-optional" content={content} onChange={setContent} placeholder={t('lesson.coachingPlaceholder')} />
              </div>
            </div>
          )}

          {contentType === 'webinar' && (
            <div className="space-y-4">
              <div className="p-4 bg-accent/5 border border-accent/20 rounded-lg text-sm text-muted-foreground">
                {t('lesson.webinarInfo')}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lesson-date-time">{t('lesson.dateTime')}</Label>
                <Input id="lesson-date-time" type="datetime-local" value={webinarStartsAt} onChange={e => setWebinarStartsAt(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label id="lesson-webinar-details">{t('lesson.webinarDetails')}</Label>
                <RichTextEditor labelledBy="lesson-webinar-details" content={content} onChange={setContent} placeholder={t('lesson.webinarPlaceholder')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lesson-live-link">{t('lesson.liveLink')}</Label>
                <Input id="lesson-live-link" value={webinarLiveUrl} onChange={e => setWebinarLiveUrl(e.target.value)} placeholder="https://zoom.us/j/..." />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lesson-recording">{t('lesson.recording')}</Label>
                <Textarea id="lesson-recording" value={webinarRecordedUrl} onChange={e => setWebinarRecordedUrl(e.target.value)} rows={3} placeholder='<iframe src="https://player.vimeo.com/...">' />
              </div>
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
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 h-7 text-xs"
                onClick={() => attachFileRef.current?.click()}
                disabled={uploadingAttachment}
              >
                {uploadingAttachment
                  ? <Loader2 className="w-3 h-3 animate-spin" />
                  : <UploadIcon className="w-3 h-3" />}
                {t('lesson.addFile')}
              </Button>
              <input ref={attachFileRef} type="file" className="hidden" onChange={handleAttachUpload} />
            </div>
            <p className="text-xs text-muted-foreground">{t('lesson.attachmentsPublic')}</p>
            {attachments.length === 0 && (
              <p className="text-xs text-muted-foreground">{t('lesson.noAttachments')}</p>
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

          {/* Preview */}
          <div className="border-t border-border pt-4 space-y-1">
            <div className="flex items-center gap-2">
              <Checkbox
                id="lesson-free-preview"
                checked={isFreePreview}
                onCheckedChange={(v) => setIsFreePreview(!!v)}
              />
              <Label htmlFor="lesson-free-preview" className="cursor-pointer flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-muted-foreground" />
                {t('lesson.previewLabel')}
              </Label>
            </div>
            <p className="text-xs text-muted-foreground pl-6">
              {t('lesson.previewHint')}
            </p>
          </div>

          {/* Reflection question */}
          <div className="border-t border-border pt-4 space-y-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id="reflection-enabled-new"
                checked={reflectionEnabled}
                onCheckedChange={(v) => setReflectionEnabled(!!v)}
              />
              <Label htmlFor="reflection-enabled-new" className="cursor-pointer flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-muted-foreground" />
                {t('lesson.reflectionEnable')}
              </Label>
            </div>
            {reflectionEnabled && (
              <div className="space-y-1.5 pl-6">
                <Label htmlFor="lesson-reflection-question">{t('lesson.reflectionQuestion')}</Label>
                <Textarea
                  id="lesson-reflection-question"
                  value={reflectionQuestion}
                  onChange={e => setReflectionQuestion(e.target.value)}
                  placeholder={t('lesson.reflectionPlaceholder')}
                  rows={2}
                />
              </div>
            )}
          </div>

          {/* Discord thread (admin-only) */}
          {isAdmin && <div className="border-t border-border pt-4 space-y-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id="discord-thread-enabled"
                checked={discordThreadEnabled}
                onCheckedChange={(v) => setDiscordThreadEnabled(!!v)}
              />
              <Label htmlFor="discord-thread-enabled" className="cursor-pointer flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-muted-foreground" />
                {t('lesson.discordEnable')}
              </Label>
            </div>
            {discordThreadEnabled && editingLesson?.discord_thread_id && (
              <p className="text-xs text-muted-foreground pl-6">
                {t('lesson.threadId')} <span className="font-mono">{editingLesson.discord_thread_id}</span>
                {' '}{t('lesson.threadExists')}
              </p>
            )}
            {discordThreadEnabled && !editingLesson?.discord_thread_id && (
              <p className="text-xs text-muted-foreground pl-6">
                {t('lesson.threadWillCreate')}
              </p>
            )}
          </div>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => guard(onClose)}>{t('common.cancel')}</Button>
          <Button onClick={handleSave} disabled={saving || !title.trim()}>
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
            {editingLesson ? t('common.saveChanges') : t('lesson.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
