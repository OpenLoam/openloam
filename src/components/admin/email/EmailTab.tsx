import { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { Clock, Loader2, MessageSquare, Send as SendIcon, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { RichTextEditor } from '@/components/RichTextEditor';
import { supabase } from '@/integrations/supabase/client';
import { siteConfig } from '@/config/site';
import enBlogg from '@/i18n/locales/en/blogg.json';
import { contentTexts } from '@/i18n/contentTexts';
import { LanguageButtons } from '@/components/admin/ContentLanguageTabs';
import { useLanguages } from '@/hooks/useLanguages';
import { baseLanguage, cleanTranslations, type Translations } from '@/lib/contentTranslations';
import { languageName, pageLanguages, type AppLanguage } from '@/lib/languages';
import { functionErrorText, readFunctionError } from '@/lib/functionError';
import { useModules } from '@/hooks/useModules';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { MAIL_PROVIDER_NAMES } from '@/lib/mailProvider';
import { ACTIVE_ENROLLMENT_STATUSES } from '@/lib/enrollmentStatus';
import { isOptInCategory } from '@/lib/emailCategories';
import { reuseRecipientType, type FormRecipientType } from '@/lib/emailHistory';
import { datetimeLocalToISO, toDatetimeLocal } from '@/lib/datetimeLocal';
import { isFutureLocal, suggestedSendAt } from '@/lib/scheduledEmail';
import type { Course } from '@/components/admin/types';
import { EmailAutomations } from './EmailAutomations';
import { EmailHistory } from './EmailHistory';
import { EmailTemplates } from './EmailTemplates';
import { PlaceholderList } from './PlaceholderList';
import { ScheduledEmails } from './ScheduledEmails';
import { SCHEDULED_KEY, saveScheduled, type ScheduledEmail } from './scheduledStore';
import type { EmailTemplate } from './templateStore';
import type { SentEmailFull } from './sentEmails';

function CampaignLeadsSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { t } = useTranslation('admin');
  const { data: campaigns = [] } = useQuery<{ id: string; name: string; status: string }[]>({
    queryKey: ['campaigns-for-leads-select'],
    queryFn: async () => {
      const { data } = await supabase.from('campaigns').select('id, name, status').order('created_at', { ascending: false });
      return data ?? [];
    },
  });
  return (
    <select
      aria-label={t('email.recipientTypes.campaign_leads')}
      value={value}
      onChange={e => onChange(e.target.value)}
      className="w-full border border-input rounded-lg px-3 py-2 text-sm bg-background text-foreground mt-1"
    >
      <option value="">{t('email.allCampaignLeads')}</option>
      {campaigns.map(c => (
        <option key={c.id} value={c.id}>{c.name} ({c.status})</option>
      ))}
    </select>
  );
}

/**
 * Admin → Email. Shared by two modules: manual mailings (`newsletter`) and automatic emails
 * (`automations`). The tab is shown while either is on, with the parts that belong to it.
 */
export function EmailTab({ courses }: { courses: Course[] }) {
  const { isEnabled } = useModules();
  const mailings = isEnabled('newsletter');
  return (
    <div className="max-w-2xl space-y-5">
      {mailings ? <ManualMailing courses={courses} /> : (
        <>
          <TemplatesNeedMailings />
          <EmailAutomations courses={courses} />
          <EmailHistory courses={courses} />
        </>
      )}
    </div>
  );
}

/** Template texts are edited in the form for manual mailings, which is hidden. */
function TemplatesNeedMailings() {
  const { t } = useTranslation('admin');
  return <p className="rounded-xl border border-border bg-muted/40 p-4 text-sm text-muted-foreground">{t('email.automations.mailingsOff')}</p>;
}

function ManualMailing({ courses }: { courses: Course[] }) {
  const { t } = useTranslation('admin');
  const { isEnabled } = useModules();
  const queryClient = useQueryClient();
  const emailTabSettings = useSiteSettings();
  // '' = no choice yet (a reused email whose recipients cannot be restored exactly)
  const [recipientType, setRecipientType] = useState<FormRecipientType | ''>('all');
  const [campaignLeadsId, setCampaignLeadsId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [fromName, setFromName] = useState('');
  const [fromEmail, setFromEmail] = useState('');

  // Set sender details from admin_settings once they have loaded
  useEffect(() => {
    // Functional update: only fills in if the field is still empty, without reading state here.
    if (emailTabSettings.senderEmail) setFromEmail(prev => prev || emailTabSettings.senderEmail);
    if (emailTabSettings.senderName)  setFromName(prev => prev || emailTabSettings.senderName);
  }, [emailTabSettings.senderEmail, emailTabSettings.senderName]);
  const [emailType, setEmailType] = useState('nyheter');
  const [channel, setChannel] = useState<'email' | 'discord' | 'both'>('email');
  const [createForumPost, setCreateForumPost] = useState(false);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  // Optional English version and the loaded template
  const [subjectEn, setSubjectEn] = useState('');
  const [messageEn, setMessageEn] = useState('');
  /** The versions in other languages than Swedish and English: `{ es: { subject, html } }`. */
  const [translations, setTranslations] = useState<Translations>({});
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  // Send later: null = at once. scheduledId = the waiting mailing that is being changed.
  const [sendAt, setSendAt] = useState<string | null>(null);
  const [scheduledId, setScheduledId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // The texts. For a waiting mailing everything that is saved with it, for a template also the type.
  const { guard, loaded, saved } = useUnsavedForm({
    subject, message, subjectEn, messageEn, translations: cleanTranslations(translations),
    ...(activeTemplateId || scheduledId ? { emailType } : {}),
    ...(scheduledId ? { sendAt, recipientType, courseId, campaignLeadsId, fromName, fromEmail } : {}),
  });
  const [result, setResult] = useState<{ succeeded: number; failed: number; mailError?: string | null; discordSent?: number; discordFailed?: number; forumUrl?: string } | null>(null);
  const [error, setError] = useState('');

  // Fetch estimated recipient count
  const { data: recipientCount = 0 } = useQuery({
    queryKey: ['email-recipients', recipientType, courseId, campaignLeadsId],
    queryFn: async () => {
      if (recipientType === 'all') {
        const { count } = await supabase
          .from('profiles')
          .select('id', { count: 'exact', head: true });
        return count ?? 0;
      } else if (recipientType === 'all_including_leads') {
        const [{ count: users }, { count: leads }] = await Promise.all([
          supabase.from('profiles').select('id', { count: 'exact', head: true }),
          supabase.from('campaign_leads').select('id', { count: 'exact', head: true }),
        ]);
        return (users ?? 0) + (leads ?? 0);
      } else if (recipientType === 'course' && courseId) {
        const { count } = await supabase
          .from('enrollments')
          .select('id', { count: 'exact', head: true })
          .eq('course_id', courseId)
          .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]); // same selection as send-email
        return count ?? 0;
      } else if (recipientType === 'campaign_leads') {
        const q = supabase.from('campaign_leads').select('id', { count: 'exact', head: true });
        if (campaignLeadsId) q.eq('campaign_id', campaignLeadsId);
        const { count } = await q;
        return count ?? 0;
      }
      return 0;
    },
  });

  // The first text is in the base language; the versions below it in the site's other languages. One that has a text
  // is shown also when its language has been turned off, since it would be sent.
  const { enabled: languages } = useLanguages();
  const base = baseLanguage(languages);
  const written = [...(subjectEn || messageEn ? ['en'] : []), ...Object.keys(cleanTranslations(translations))];
  const others = pageLanguages(languages, written).filter((l) => l !== base || written.includes(l));
  const [pickedOther, setPickedOther] = useState<AppLanguage | null>(null);
  const other = [pickedOther, written[0], 'en'].find((l) => l && others.includes(l)) ?? others[0];
  const otherText = (field: 'subject' | 'html') => (other === 'en' ? (field === 'subject' ? subjectEn : messageEn) : translations[other]?.[field] ?? '');
  const setOtherText = (field: 'subject' | 'html', value: string) => {
    if (other === 'en') (field === 'subject' ? setSubjectEn : setMessageEn)(value);
    else setTranslations((cur) => ({ ...cur, [other]: { ...cur[other], [field]: value } }));
  };

  const clearMessage = () => {
    setSubject('');
    setMessage('');
    setSubjectEn('');
    setMessageEn('');
    setTranslations({});
    setActiveTemplateId(null);
    setSendAt(null);
    setScheduledId(null);
    loaded();
  };

  // Only email can wait: Discord is sent with the admin's own session.
  const toggleSendLater = (on: boolean) => {
    setSendAt(on ? toDatetimeLocal(suggestedSendAt()) : null);
    if (on) { setChannel('email'); setCreateForumPost(false); }
  };

  const handleSchedule = async (at: string, recipients: FormRecipientType) => {
    if (!isFutureLocal(at)) { setError(t('email.scheduled.pastTime')); return; }
    setSending(true);
    setError('');
    setResult(null);
    try {
      const saved = await saveScheduled(scheduledId, {
        send_at: datetimeLocalToISO(at), subject: subject.trim(), html: message,
        subject_en: subjectEn.trim(), html_en: messageEn.trim() ? messageEn : '',
        translations: cleanTranslations(translations),
        recipient_type: recipients, course_id: recipients === 'course' ? courseId : null,
        campaign_id: recipients === 'campaign_leads' ? campaignLeadsId || null : null,
        from_name: fromName.trim(), from_email: fromEmail.trim(), email_type: emailType,
      });
      if (saved) { toast.success(t('email.scheduled.saved')); clearMessage(); } else setError(t('email.scheduled.tooLate'));
      void queryClient.invalidateQueries({ queryKey: SCHEDULED_KEY });
    } catch (e) {
      setError(t('email.scheduled.failed', { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      setSending(false);
    }
  };

  const handleSend = async () => {
    if (!subject.trim() || !message.trim()) {
      setError(t('email.subjectMessageRequired'));
      return;
    }
    if (channel !== 'discord' && recipientType === '') {
      setError(t('email.pickRecipients'));
      return;
    }
    if (recipientType === 'course' && !courseId) {
      setError(t('email.pickCourse'));
      return;
    }
    if (sendAt !== null && recipientType !== '') return handleSchedule(sendAt, recipientType);
    setSending(true);
    setError('');
    setResult(null);

    let emailResult: { succeeded: number; failed: number } | null = null;
    let discordResult: { sent: number; failed: number } | null = null;

    // JWT for the protected /api/discord-* endpoints (requires admin).
    const { data: { session } } = await supabase.auth.getSession();
    const discordAuthHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session?.access_token ?? ''}`,
    };

    // 1. Create the forum post first — the URL is then used in the DM
    let forumUrl: string | undefined;
    if (createForumPost) {
      try {
        const forumRes = await fetch('/api/discord-post', {
          method: 'POST',
          headers: discordAuthHeaders,
          body: JSON.stringify({ mode: 'newsletter', title: subject.trim(), html: message }),
        });
        if (forumRes.ok) {
          const data = await forumRes.json() as { url: string };
          forumUrl = data.url;
        }
      } catch (forumErr) {
        console.error('Forum post failed:', forumErr);
      }
    }

    // 2. Send email
    if (channel === 'email' || channel === 'both') {
      const { data, error: fnErr } = await supabase.functions.invoke('send-email', {
        body: { subject: subject.trim(), html: message, recipientType, courseId: courseId || undefined, campaignId: campaignLeadsId || undefined, fromName: fromName.trim(), fromEmail: fromEmail.trim(), emailType, subjectEn: subjectEn.trim() || undefined, htmlEn: messageEn.trim() ? messageEn : undefined, translations: cleanTranslations(translations) },
      });
      if (fnErr) {
        const { payload } = await readFunctionError(fnErr);
        setError(t('email.sendError', { msg: functionErrorText(t, payload, { detail: true }) ?? fnErr.message }));
        setSending(false);
        return;
      }
      // Nobody to send to is a 200 answer with a code.
      const notSent = functionErrorText(t, data);
      if (notSent) setError(notSent);
      emailResult = data as { succeeded: number; failed: number };
    }

    // 3. Send the Discord DM (with the forum URL if available)
    if (channel === 'discord' || channel === 'both') {
      try {
        const { data: profilesWithDiscord } = await supabase
          .from('profiles')
          .select('discord_user_id')
          .not('discord_user_id', 'is', null);

        if (profilesWithDiscord && profilesWithDiscord.length > 0) {
          const { data: optedOut } = await supabase
            .from('email_preferences')
            .select('user_id')
            .eq('category', emailType)
            .eq('discord_opted_in', false);

          const optedOutIds = new Set((optedOut ?? []).map((p: { user_id: string }) => p.user_id));
          const discordIds = (profilesWithDiscord as { discord_user_id: string }[])
            .map(p => p.discord_user_id)
            .filter(id => !optedOutIds.has(id));

          if (discordIds.length > 0) {
            const excerpt = message.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
            const res = await fetch('/api/discord-notify', {
              method: 'POST',
              headers: discordAuthHeaders,
              body: JSON.stringify({
                discord_user_ids: discordIds,
                title: subject.trim(),
                body: excerpt,
                url: siteConfig.url,
                discord_thread_url: forumUrl,
                labels: contentTexts('blogg', enBlogg, base).discordMessage,
              }),
            });
            if (res.ok) discordResult = await res.json() as { sent: number; failed: number };
          }
        }
      } catch (discordErr) {
        console.error('Discord mailing failed:', discordErr);
      }
    }

    setSending(false);
    setResult({
      succeeded: emailResult?.succeeded ?? 0,
      failed: emailResult?.failed ?? 0,
      discordSent: discordResult?.sent,
      discordFailed: discordResult?.failed,
      forumUrl,
    });
    if ((emailResult?.succeeded ?? 0) > 0 || (discordResult?.sent ?? 0) > 0) {
      clearMessage();
      queryClient.invalidateQueries({ queryKey: ['sent-emails'] });
    }
  };

  const handleReuse = (email: SentEmailFull) => {
    setSubject(email.subject);
    setMessage(email.html);
    setFromName(email.from_name ?? '');
    setFromEmail(email.from_email ?? '');
    setEmailType(email.email_type ?? 'nyheter');
    setRecipientType(reuseRecipientType(email.recipient_type, email.course_id) ?? '');
    setCourseId(email.course_id ?? '');
    setCampaignLeadsId('');
    // Empty when none was sent (or the columns are missing in the database)
    setSubjectEn(email.subject_en ?? '');
    setMessageEn(email.html_en ?? '');
    setTranslations(email.translations ?? {});
    setActiveTemplateId(null);
    setSendAt(null);
    setScheduledId(null);
    loaded();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleEditScheduled = (mail: ScheduledEmail) => {
    setSubject(mail.subject);
    setMessage(mail.html);
    setSubjectEn(mail.subject_en);
    setMessageEn(mail.html_en);
    setTranslations(mail.translations ?? {});
    setFromName(mail.from_name);
    setFromEmail(mail.from_email);
    setEmailType(mail.email_type);
    setRecipientType(mail.recipient_type);
    setCourseId(mail.course_id ?? '');
    setCampaignLeadsId(mail.campaign_id ?? '');
    setActiveTemplateId(null);
    setChannel('email');
    setCreateForumPost(false);
    setSendAt(toDatetimeLocal(new Date(mail.send_at)));
    setScheduledId(mail.id);
    setError('');
    setResult(null);
    loaded();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // A template fills subject, message (both languages) and mail type; recipients and sender stay as they are.
  const handleApplyTemplate = (tpl: EmailTemplate) => {
    setSubject(tpl.subject);
    setMessage(tpl.html);
    setSubjectEn(tpl.subject_en);
    setMessageEn(tpl.html_en);
    setTranslations(tpl.translations ?? {});
    setEmailType(tpl.email_type);
    setActiveTemplateId(tpl.id);
    // In a waiting mailing the template's text is a change that has not been saved.
    if (!scheduledId) loaded();
  };

  const publishedCourses = courses.filter(c => c.is_published || true); // show all courses

  return (
    <>
      {/* Info-ruta */}
      <div className="bg-accent/5 border border-accent/20 rounded-xl p-4 text-sm text-muted-foreground">
        <p className="font-medium text-foreground mb-1 flex items-center gap-2">
          <SendIcon className="w-4 h-4 text-accent" />
          {t('email.introTitle')}
        </p>
        <p>{t('email.introBefore', { provider: MAIL_PROVIDER_NAMES[emailTabSettings.mailProvider] })} <code className="bg-muted px-1 rounded text-xs">send-email</code>{t('email.introAfter', { bot: emailTabSettings.discordBotName })}</p>
      </div>

      <ScheduledEmails courses={courses} editingId={scheduledId} onEdit={(mail) => guard(() => handleEditScheduled(mail))} onDeleted={(id) => { if (id === scheduledId) clearMessage(); }} />

      <EmailTemplates
        current={{ subject, subject_en: subjectEn, html: message, html_en: messageEn, translations, email_type: emailType }}
        activeId={activeTemplateId}
        onApply={(tpl) => guard(() => handleApplyTemplate(tpl))}
        onActiveChange={setActiveTemplateId}
        onSaved={() => { if (!scheduledId) saved(); }}
      />

      <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-5">
        {/* Channel */}
        <div className="space-y-2">
          <Label id="email-channel">{t('email.channel')}</Label>
          <div role="group" aria-labelledby="email-channel" className="flex gap-2">
            {(['email', 'discord', 'both'] as const).map((ch) => (
              <button
                key={ch}
                aria-pressed={channel === ch}
                onClick={() => setChannel(ch)}
                disabled={sendAt !== null && ch !== 'email'}
                className={`disabled:opacity-50 disabled:cursor-not-allowed flex-1 px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${channel === ch ? 'border-accent bg-accent/10 text-accent' : 'border-border text-muted-foreground hover:border-muted-foreground'}`}
              >
                {ch === 'email' ? `✉️ ${t('email.channelEmail')}` : ch === 'discord' ? '🟣 Discord' : `✉️ + 🟣 ${t('email.channelBoth')}`}
              </button>
            ))}
          </div>
        </div>

        {/* Forum post on Discord */}
        <div className="flex items-start gap-3 pt-1 pb-1">
          <Switch checked={createForumPost} disabled={sendAt !== null} onCheckedChange={setCreateForumPost} id="forum-post" />
          <div>
            <label htmlFor="forum-post" className="text-sm font-medium text-foreground cursor-pointer flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-discord" />
              {t('email.forumPost')}
            </label>
            <p className="text-xs text-muted-foreground mt-0.5">{t('email.forumPostHint')}</p>
          </div>
        </div>

        {/* Recipients */}
        <div className="space-y-2">
          <Label id="email-recipients">{t('email.recipients')}</Label>
          <div role="group" aria-labelledby="email-recipients" className="flex gap-2 flex-wrap">
            {(['all', 'all_including_leads', 'course', 'campaign_leads'] as const).map(key => (
              <button
                key={key}
                aria-pressed={recipientType === key}
                onClick={() => setRecipientType(key)}
                className={`flex-1 px-4 py-2.5 rounded-lg border text-sm font-medium transition-colors ${recipientType === key ? 'border-accent bg-accent/10 text-accent' : 'border-border text-muted-foreground hover:border-muted-foreground'}`}
              >
                {t(`email.recipientTypes.${key}`)}
              </button>
            ))}
          </div>

          {recipientType === 'course' && (
            <select
              aria-label={t('email.pickCourseOption')}
              value={courseId}
              onChange={e => setCourseId(e.target.value)}
              className="w-full border border-input rounded-lg px-3 py-2 text-sm bg-background text-foreground mt-1"
            >
              <option value="">{t('email.pickCourseOption')}</option>
              {publishedCourses.map(c => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          )}

          {recipientType === 'campaign_leads' && (
            <CampaignLeadsSelect value={campaignLeadsId} onChange={setCampaignLeadsId} />
          )}

          {recipientType === '' && (
            <p className="text-xs text-amber-800">{t('email.pickRecipients')}</p>
          )}

          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            {t('email.estimatedRecipients')} <span className="font-medium text-foreground">{recipientCount}</span>
          </p>
        </div>

        {/* Sender */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="email-sender-name">{t('email.senderName')}</Label>
            <Input id="email-sender-name" value={fromName} onChange={e => setFromName(e.target.value)} placeholder={siteConfig.owner.name} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email-sender-email">{t('email.senderEmail')}</Label>
            <Input id="email-sender-email" value={fromEmail} onChange={e => setFromEmail(e.target.value)} placeholder={`noreply@${siteConfig.domain}`} type="email" />
          </div>
        </div>

        {/* Email type */}
        <div className="space-y-1.5">
          <Label htmlFor="email-type">{t('email.type')}</Label>
          <select
            id="email-type"
            value={emailType}
            onChange={e => setEmailType(e.target.value)}
            className="w-full border border-input rounded-lg px-3 py-2 text-sm bg-background text-foreground"
          >
            <option value="kursinfo">🔒 {t('email.typeOptions.kursinfo')}</option>
            <option value="kursaktiviteter">{t('email.types.kursaktiviteter')}</option>
            <option value="nykurser">{t('email.types.nykurser')}</option>
            <option value="marknadsforing">{t('email.typeOptions.marknadsforing')}</option>
            <option value="nyheter">{t('email.types.nyheter')}</option>
          </select>
          <p className="text-xs text-muted-foreground">
            {emailType === 'kursinfo'
              ? t('email.mandatoryHint')
              : isOptInCategory(emailType) ? t('email.optInHint') : t('email.optOutHint')}
          </p>
        </div>

        {/* Subject */}
        <div className="space-y-1.5">
          <Label htmlFor="email-subject">{t('email.subject')}</Label>
          <Input id="email-subject" value={subject} onChange={e => setSubject(e.target.value)} placeholder={t('email.subjectPlaceholder')} />
        </div>

        {/* Message */}
        <div className="space-y-1.5">
          <Label id="email-message">{t('email.message')}</Label>
          <RichTextEditor labelledBy="email-message" linkLanguage={base} absoluteLinks content={message} onChange={setMessage} />
        </div>

        <PlaceholderList />

        {/* The versions in the site's other languages (optional) */}
        {others.length > 0 && (
          <details className="rounded-lg border border-border p-3" open={written.length > 0}>
            <summary className="text-sm font-medium text-foreground cursor-pointer">{t('email.versions.title')}</summary>
            <div className="space-y-3 pt-3">
              <p className="text-xs text-muted-foreground">{t('email.versions.hint', { base: languageName(base) })}</p>
              {others.length > 1 && <LanguageButtons languages={others} value={other} onChange={setPickedOther} label={t('email.versions.title')} />}
              <div className="space-y-1.5">
                <Label htmlFor="email-subject-2">{t('email.versions.subject', { language: languageName(other) })}</Label>
                <Input id="email-subject-2" lang={other} value={otherText('subject')} onChange={e => setOtherText('subject', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label id="email-message-2">{t('email.versions.message', { language: languageName(other) })}</Label>
                <RichTextEditor key={other} labelledBy="email-message-2" linkLanguage={other} absoluteLinks content={otherText('html')} onChange={(html) => setOtherText('html', html)} />
              </div>
            </div>
          </details>
        )}

        {/* Send later */}
        <div className="rounded-lg border border-border p-3 space-y-3">
          <div className="flex items-start gap-3">
            {/* A waiting mailing keeps its time: "now" here would send it twice */}
            <Switch checked={sendAt !== null} onCheckedChange={toggleSendLater} disabled={scheduledId !== null} id="send-later" />
            <div>
              <label htmlFor="send-later" className="text-sm font-medium text-foreground cursor-pointer flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />{t('email.scheduled.later')}
              </label>
              <p className="text-xs text-muted-foreground mt-0.5">{t('email.scheduled.laterHint')}</p>
            </div>
          </div>
          {sendAt !== null && (
            <div className="space-y-1.5">
              <Label htmlFor="send-at">{t('email.scheduled.time')}</Label>
              <Input id="send-at" type="datetime-local" className="w-auto" value={sendAt} onChange={e => setSendAt(e.target.value)} />
              <p className="text-xs text-muted-foreground">{t('email.scheduled.timeHint', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}</p>
            </div>
          )}
          {scheduledId && (
            <p className="text-xs text-foreground">
              {t('email.scheduled.editing')}{' '}
              <button type="button" className="underline" onClick={() => guard(clearMessage)}>{t('email.scheduled.stopEditing')}</button>
            </p>
          )}
        </div>

        {error && (
          <div className="bg-destructive/10 text-destructive text-sm rounded-lg px-4 py-3 border border-destructive/20">
            {error}
          </div>
        )}

        {result && (
          <div className="text-sm rounded-lg px-4 py-3 border bg-muted/40 border-border space-y-1">
            {result.succeeded > 0 && <p className="text-green-700 dark:text-green-400">✉️ {t('email.resultSent', { count: result.succeeded })}</p>}
            {result.failed > 0 && <p className="text-destructive">✗ {t('email.resultFailed', { count: result.failed })}{result.mailError ? ` (${result.mailError})` : ''}</p>}
            {result.discordSent !== undefined && result.discordSent > 0 && <p className="text-discord">🟣 {t('email.resultDiscordSent', { count: result.discordSent })}</p>}
            {result.discordFailed !== undefined && result.discordFailed > 0 && <p className="text-destructive">✗ {t('email.resultDiscordFailed', { count: result.discordFailed })}</p>}
            {result.forumUrl && <p className="text-discord">💬 {t('email.resultForum')} <a href={result.forumUrl} target="_blank" rel="noopener noreferrer" className="underline">{result.forumUrl}</a></p>}
          </div>
        )}

        <Button onClick={handleSend} disabled={sending || !subject.trim() || !message.trim()} className="w-full gap-2">
          {sending
            ? <><Loader2 className="w-4 h-4 animate-spin" />{sendAt !== null ? t('email.scheduled.saving') : t('email.sending')}</>
            : sendAt !== null ? <><Clock className="w-4 h-4" />{scheduledId ? t('email.scheduled.update') : t('email.scheduled.schedule')}</>
            : <><SendIcon className="w-4 h-4" />{channel === 'email' ? t('email.sendEmail', { count: recipientCount }) : channel === 'discord' ? t('email.sendDiscord') : t('email.sendBoth')}</>
          }
        </Button>
      </div>

      {isEnabled('automations') && <EmailAutomations courses={courses} />}

      <EmailHistory courses={courses} onReuse={(email) => guard(() => handleReuse(email))} />
    </>
  );
}
