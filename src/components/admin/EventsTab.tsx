import { useState } from 'react';
import { toast } from 'sonner';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { RichTextEditor } from '@/components/RichTextEditor';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Edit, Trash2, Loader2, Calendar, MapPin, Users, Clock, X, Lock } from 'lucide-react';
import { siteConfig } from '@/config/site';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';
import { route } from '@/lib/routes';
import { localeFor } from '@/lib/formatDate';
import { getNextOccurrences, hasEnded, lastOccurrenceDate, stockholmDate } from '@/lib/eventOccurrences';
import { RETENTION } from '@/lib/privacyPolicy';
import { isPastSignupRetention } from '@/lib/signupRetention';
import { useContentLanguages } from '@/hooks/useContentLanguages';
import { ContentLanguageTabs } from '@/components/admin/ContentLanguageTabs';
import { translationsPayload, type Translations } from '@/lib/contentTranslations';
import { fetchMeetingLinks } from '@/lib/meetingLinks';
import { EVENT_COLUMNS } from '@/lib/publicColumns';
import { deletePurchasableItem } from '@/lib/purchasedItemDeletion';
import { isPurchasedSignup, PURCHASE_COLUMNS, removeEventSignup } from '@/lib/signupRemoval';
import { DeletionBlockedDialog, type BlockedDeletion } from '@/components/admin/DeletionBlockedDialog';

/* ─── types ─── */
type Event = {
  id: string;
  title: string;
  title_en: string | null;
  description: string | null;
  description_en: string | null;
  translations?: Translations;
  event_type: 'single' | 'recurring';
  recurrence_rule: string | null;
  recurrence_day: number | null;
  recurrence_count: number | null;
  recurrence_until: string | null;
  start_time: string;
  end_time: string | null;
  duration_minutes: number;
  location_type: 'online' | 'physical' | 'hybrid';
  location_name: string | null;
  location_url: string | null;
  max_participants: number | null;
  is_published: boolean;
  discord_scheduled_event_id?: string | null;
  created_at: string;
};

type EventForm = {
  title: string;
  title_en: string;
  description: string;
  description_en: string;
  translations?: Translations;
  event_type: 'single' | 'recurring';
  recurrence_rule: string;
  recurrence_day: string;
  recurrence_end: 'never' | 'count' | 'until';
  recurrence_count: string;
  recurrence_until: string;
  start_time: string;
  end_time: string;
  duration_minutes: string;
  location_type: 'online' | 'physical' | 'hybrid';
  location_name: string;
  location_url: string;
  max_participants: string;
  price_type: 'free' | 'paid' | 'donation';
  price_sek: string;
  currency: string;
  donation_url: string;
  is_published: boolean;
};

const emptyForm = (): EventForm => ({
  title: '',
  title_en: '',
  description: '',
  description_en: '',
  event_type: 'single',
  recurrence_rule: '',
  recurrence_day: '',
  recurrence_end: 'never',
  recurrence_count: '',
  recurrence_until: '',
  start_time: '',
  end_time: '',
  duration_minutes: '60',
  location_type: 'online',
  location_name: '',
  location_url: '',
  max_participants: '',
  price_type: 'free',
  price_sek: '',
  currency: 'SEK',
  donation_url: '',
  is_published: false,
});

// Weekdays (0 = Sunday) and frequencies: admin namespace, events.days / events.daysPlural / events.rules
const DAY_INDEXES = [0, 1, 2, 3, 4, 5, 6];

/** The voice channel's id from a link such as https://discord.com/channels/{server}/{channel}. */
function discordChannelId(url: string): string | undefined {
  const m = url.trim().match(/discord(?:app)?\.com\/channels\/\d{17,20}\/(\d{17,20})/);
  return m?.[1];
}

function toLocalDatetime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function EventsTab() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { defaultLanguage } = useDefaultLanguage();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null); // event id or 'new'
  const [form, setForm] = useState<EventForm>(emptyForm());
  const { guard, loaded } = useUnsavedForm(form, { open: editing !== null });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  // An event with paid sign-ups can't be deleted: the database refuses and the dialog says why.
  const [blocked, setBlocked] = useState<(BlockedDeletion & { event: Event }) | null>(null);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const content = useContentLanguages();
  const [viewingSignups, setViewingSignups] = useState<Event | null>(null);

  /* ─── queries ─── */
  const { data: events = [], isLoading } = useQuery({
    queryKey: ['admin-events'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select(EVENT_COLUMNS)
        .order('start_time', { ascending: true });
      if (error) throw error;
      // Must not be left out quietly: the form would then save an empty link.
      const links = await fetchMeetingLinks('event');
      return (data ?? []).map((e) => ({ ...e, location_url: links.get(e.id)?.url ?? null })) as Event[];
    },
  });

  // Confirmed signups per (event, date). max_participants applies per occurrence,
  // so the list shows the count for the next occurrence (like the public page), not the sum over all dates.
  const { data: signupCounts = {} } = useQuery({
    queryKey: ['admin-event-signups'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('event_signups')
        .select('event_id, event_date')
        .eq('payment_status', 'paid');
      if (error) throw error;
      const counts: Record<string, number> = {};
      (data ?? []).forEach(s => {
        const key = `${s.event_id}|${s.event_date}`;
        counts[key] = (counts[key] || 0) + 1;
      });
      return counts;
    },
  });

  /** The date the list counts signups for: the next occurrence, otherwise the last. */
  function countDate(event: Event): string | null {
    if (event.event_type !== 'recurring') return stockholmDate(new Date(event.start_time));
    const next = getNextOccurrences(event, 1)[0];
    return next ? stockholmDate(next) : lastOccurrenceDate(event);
  }

  /* ─── handlers ─── */
  function openNew() {
    setForm(emptyForm());
    content.setLang(null);
    loaded();
    setEditing('new');
  }

  function openEdit(event: Event) {
    setForm({
      title: event.title,
      title_en: event.title_en ?? '',
      description: event.description ?? '',
      description_en: event.description_en ?? '',
      translations: event.translations,
      event_type: event.event_type,
      recurrence_rule: event.recurrence_rule ?? '',
      recurrence_day: event.recurrence_day?.toString() ?? '',
      recurrence_end: event.recurrence_count ? 'count' : event.recurrence_until ? 'until' : 'never',
      recurrence_count: event.recurrence_count?.toString() ?? '',
      recurrence_until: event.recurrence_until ?? '',
      start_time: toLocalDatetime(event.start_time),
      end_time: event.end_time ? toLocalDatetime(event.end_time) : '',
      duration_minutes: event.duration_minutes.toString(),
      location_type: event.location_type,
      location_name: event.location_name ?? '',
      location_url: event.location_url ?? '',
      max_participants: event.max_participants?.toString() ?? '',
      price_type: (event as Event & { price_type?: 'free'|'paid'|'donation' }).price_type ?? 'free',
      price_sek: (event as Event & { price_cents?: number|null }).price_cents
        ? String(((event as Event & { price_cents?: number }).price_cents!) / 100)
        : '',
      currency: (event as Event & { currency?: string }).currency ?? 'SEK',
      donation_url: (event as Event & { donation_url?: string|null }).donation_url ?? '',
      is_published: event.is_published,
    });
    content.setLang(null);
    loaded();
    setEditing(event.id);
  }

  async function handleSave() {
    if (!form.title.trim() || !form.start_time) return;
    setSaving(true);
    try {
      const priceCents = form.price_type === 'paid' && form.price_sek
        ? Math.round(parseFloat(form.price_sek) * 100)
        : null;

      const payload = {
        title: form.title.trim(),
        title_en: form.title_en.trim() || null,
        description: form.description || null,
        description_en: form.description_en || null,
        ...translationsPayload(form.translations, events.find(e => e.id === editing)),
        event_type: form.event_type,
        recurrence_rule: form.event_type === 'recurring' ? (form.recurrence_rule || null) : null,
        recurrence_day: form.event_type === 'recurring' && form.recurrence_day !== '' ? parseInt(form.recurrence_day) : null,
        recurrence_count: form.event_type === 'recurring' && form.recurrence_end === 'count' && parseInt(form.recurrence_count) > 0
          ? parseInt(form.recurrence_count) : null,
        recurrence_until: form.event_type === 'recurring' && form.recurrence_end === 'until' && form.recurrence_until
          ? form.recurrence_until : null,
        start_time: new Date(form.start_time).toISOString(),
        end_time: form.end_time ? new Date(form.end_time).toISOString() : null,
        duration_minutes: parseInt(form.duration_minutes) || 60,
        location_type: form.location_type,
        location_name: form.location_name.trim() || null,
        location_url: form.location_url.trim() || null,
        max_participants: form.max_participants ? parseInt(form.max_participants) : null,
        price_type: form.price_type,
        price_cents: priceCents,
        currency: form.currency || 'SEK',
        donation_url: form.price_type === 'donation' ? (form.donation_url.trim() || null) : null,
        is_published: form.is_published,
      };

      let eventId: string;
      if (editing === 'new') {
        const { data, error } = await supabase.from('events').insert(payload).select('id').single();
        if (error) throw error;
        if (!data) throw new Error("insert returned no row");
        eventId = data.id;
      } else {
        const { error } = await supabase.from('events').update(payload).eq('id', editing);
        if (error) throw error;
        eventId = editing!;
      }

      queryClient.invalidateQueries({ queryKey: ['admin-events'] });

      // Discord Scheduled Event for published + online. The API updates the event's existing
      // Discord event (id saved on the event) instead of creating a new one on every save.
      // Recurring events are scheduled on the next occurrence.
      const nextStart = form.event_type === 'recurring'
        ? getNextOccurrences({
            event_type: 'recurring',
            recurrence_rule: payload.recurrence_rule,
            start_time: payload.start_time,
            recurrence_count: payload.recurrence_count,
            recurrence_until: payload.recurrence_until,
          }, 1)[0] ?? null
        : new Date(payload.start_time);
      const existingDiscordId = events.find(e => e.id === eventId)?.discord_scheduled_event_id ?? undefined;
      if (form.is_published && form.location_type !== 'physical' && nextStart && nextStart > new Date()) {
        const { data: { session } } = await supabase.auth.getSession();
        fetch('/api/discord-scheduled-event', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session?.access_token ?? ''}`,
          },
          body: JSON.stringify({
            title: form.title.trim(),
            description: (() => {
              const base = form.description
                ? form.description.replace(/<[^>]*>/g, '').slice(0, 440)
                : '';
              const cta = t('events.discordSignup', { lng: defaultLanguage, url: `${siteConfig.domain}${route('community', defaultLanguage)}` });
              return base ? `${base}\n\n${cta}` : cta;
            })(),
            start_iso: nextStart.toISOString(),
            duration_minutes: parseInt(form.duration_minutes) || 60,
            discord_event_id: existingDiscordId,
            channel_id: discordChannelId(form.location_url),
          }),
        })
          .then(r => (r.ok ? r.json() : null))
          .then(async (res: { discord_event_id?: string } | null) => {
            if (res?.discord_event_id && res.discord_event_id !== existingDiscordId) {
              await supabase.from('events').update({ discord_scheduled_event_id: res.discord_event_id }).eq('id', eventId);
              queryClient.invalidateQueries({ queryKey: ['admin-events'] });
            }
          })
          .catch(() => {}); // fire-and-forget
      }

      setEditing(null);
    } catch (err) {
      console.error('Save event error:', err);
      alert(t('events.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(event: Event, button: HTMLElement) {
    setDeleting(event.id);
    const result = await deletePurchasableItem('events', event.id);
    setDeleting(null);
    queryClient.invalidateQueries({ queryKey: ['admin-events'] });
    if (result.status === 'blocked') {
      setBlocked({ kind: 'event', title: event.title, isPublished: event.is_published, reason: result.reason, returnTo: button, event });
      setBlockedOpen(true);
    } else if (result.status === 'not_deleted') toast.error(t('deletionBlocked.event.notDeleted'));
    else if (result.status === 'error') toast.error(t('deletionBlocked.event.failed', { msg: result.message || t('common.unknownError') }));
  }

  /* ─── render ─── */
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t('events.title')}</h2>
        <Button size="sm" onClick={openNew}>
          <Plus className="w-4 h-4 mr-1" /> {t('events.new')}
        </Button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
        </div>
      ) : events.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">
          {t('events.none')}
        </p>
      ) : (
        <div className="space-y-2">
          {events.map(event => {
            const date = countDate(event);
            const count = date ? signupCounts[`${event.id}|${date}`] || 0 : 0;
            const isPast = hasEnded(event);
            const seriesEnd = event.event_type === 'recurring' ? lastOccurrenceDate(event) : null;
            return (
              <div
                key={event.id}
                className={`flex items-center justify-between gap-3 border border-border rounded-lg px-4 py-3 ${
                  isPast ? 'bg-muted/40' : ''
                }`}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm truncate">{event.title}</span>
                    {event.event_type === 'recurring' && (
                      <Badge variant="secondary" className="text-[10px]">
                        {event.recurrence_rule ? t(`events.rules.${event.recurrence_rule}`, { defaultValue: t('events.recurring') }) : t('events.recurring')}
                      </Badge>
                    )}
                    {!event.is_published && (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">{t('common.draft')}</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {event.event_type === 'recurring' && event.recurrence_day != null
                        ? t(`events.daysPlural.${event.recurrence_day}`)
                        : new Date(event.start_time).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'short', year: 'numeric' })
                      }
                      {event.event_type === 'recurring' && (
                        <span>
                          {' · '}
                          {seriesEnd
                            ? t('events.until', { date: new Date(`${seriesEnd}T12:00:00`).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'short', year: 'numeric' }) })
                            : t('events.untilFurtherNotice')}
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(event.start_time).toLocaleTimeString(localeFor(language), { hour: '2-digit', minute: '2-digit' })}
                      {' · '}{t('common.minutes', { count: event.duration_minutes })}
                    </span>
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3 h-3" />
                      {t(`events.location.${event.location_type}`)}
                      {event.location_name ? ` · ${event.location_name}` : ''}
                    </span>
                    {/* After the retention period only purchases are left, so the count would be misleading. */}
                    {(event.max_participants || count > 0) && !(date && isPastSignupRetention(date)) && (
                      <span
                        className="flex items-center gap-1"
                        title={date ? t('events.signupsForDate', { date: new Date(`${date}T12:00:00`).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'short' }) }) : undefined}
                      >
                        <Users className="w-3 h-3" />
                        {count}{event.max_participants ? `/${event.max_participants}` : ''}
                        {event.event_type === 'recurring' && date && (
                          <span>
                            {' '}({new Date(`${date}T12:00:00`).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'short' })})
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    aria-label={`${t('events.showSignups')}: ${event.title}`}
                    size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground"
                    title={t('events.showSignups')}
                    onClick={() => setViewingSignups(event)}
                  >
                    <Users className="w-3.5 h-3.5" />
                  </Button>
                  <Button aria-label={`${t('events.edit')}: ${event.title}`} title={t('events.edit')} size="icon" variant="ghost" className="h-8 w-8" onClick={() => openEdit(event)}>
                    <Edit className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    aria-label={`${t('events.delete')}: ${event.title}`}
                    size="icon" variant="ghost" className="h-8 w-8 text-destructive"
                    title={t('events.delete')}
                    disabled={deleting === event.id}
                    onClick={(e) => { if (confirm(t('events.confirmDelete'))) handleDelete(event, e.currentTarget); }}
                  >
                    {deleting === event.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <DeletionBlockedDialog
        blocked={blocked}
        open={blockedOpen}
        onClose={() => setBlockedOpen(false)}
        onEdit={() => { if (blocked) openEdit(blocked.event); }}
      />

      {/* ─── Edit/Create Dialog ─── */}
      <Dialog open={editing !== null} onOpenChange={open => { if (!open) guard(() => setEditing(null)); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing === 'new' ? t('events.new') : t('events.edit')}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <ContentLanguageTabs content={content} />

            <div>
              <Label className="text-xs" htmlFor="event-title">{t('events.titleLabel')}</Label>
              <Input id="event-title" lang={content.lang} value={content.read(form, 'title')} placeholder={content.fallback(form, 'title')}
                onChange={e => { const value = e.target.value; setForm(f => content.write(f, 'title', value)); }} />
            </div>

            {/* Typ */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="events-type" className="text-xs">{t('payments.type')}</Label>
                <Select value={form.event_type} onValueChange={v => setForm(f => ({ ...f, event_type: v as 'single' | 'recurring' }))}>
                  <SelectTrigger id="events-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="single">{t('events.single')}</SelectItem>
                    <SelectItem value="recurring">{t('events.recurring')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {form.event_type === 'recurring' && (
                <>
                  <div>
                    <Label htmlFor="events-frequency" className="text-xs">{t('events.frequency')}</Label>
                    <Select value={form.recurrence_rule} onValueChange={v => setForm(f => ({ ...f, recurrence_rule: v }))}>
                      <SelectTrigger id="events-frequency"><SelectValue placeholder={t('events.pick')} /></SelectTrigger>
                      <SelectContent>
                        {(['weekly', 'biweekly', 'monthly'] as const).map(r => (
                          <SelectItem key={r} value={r}>{t(`events.rules.${r}`)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
            </div>

            {form.event_type === 'recurring' && (
              <div>
                <Label htmlFor="events-weekday" className="text-xs">{t('events.weekday')}</Label>
                <Select value={form.recurrence_day} onValueChange={v => setForm(f => ({ ...f, recurrence_day: v }))}>
                  <SelectTrigger id="events-weekday"><SelectValue placeholder={t('events.pickDay')} /></SelectTrigger>
                  <SelectContent>
                    {DAY_INDEXES.map(i => (
                      <SelectItem key={i} value={i.toString()}>{t(`events.days.${i}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {form.event_type === 'recurring' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="events-ends" className="text-xs">{t('events.ends')}</Label>
                  <Select value={form.recurrence_end} onValueChange={v => setForm(f => ({ ...f, recurrence_end: v as EventForm['recurrence_end'] }))}>
                    <SelectTrigger id="events-ends"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="never">{t('events.endsNever')}</SelectItem>
                      <SelectItem value="count">{t('events.endsAfterCount')}</SelectItem>
                      <SelectItem value="until">{t('events.endsOnDate')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {form.recurrence_end === 'count' && (
                  <div>
                    <Label htmlFor="events-occurrence-count" className="text-xs">{t('events.occurrenceCount')}</Label>
                    <Input id="events-occurrence-count" type="number" min="1" value={form.recurrence_count} onChange={e => setForm(f => ({ ...f, recurrence_count: e.target.value }))} />
                  </div>
                )}
                {form.recurrence_end === 'until' && (
                  <div>
                    <Label htmlFor="events-last-date" className="text-xs">{t('events.lastDate')}</Label>
                    <Input id="events-last-date" type="date" value={form.recurrence_until} onChange={e => setForm(f => ({ ...f, recurrence_until: e.target.value }))} />
                  </div>
                )}
              </div>
            )}

            {form.event_type === 'recurring' && form.start_time && form.recurrence_day !== ''
              && new Date(form.start_time).getDay() !== parseInt(form.recurrence_day) && (
              <p className="text-xs text-amber-800 dark:text-amber-400">
                {t('events.weekdayMismatch', {
                  weekday: t(`events.days.${form.recurrence_day}`),
                  startDay: t(`events.days.${new Date(form.start_time).getDay()}`),
                })}
              </p>
            )}

            {/* Datum & tid */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label htmlFor="events-first-occurrence" className="text-xs">{form.event_type === 'recurring' ? t('events.firstOccurrence') : t('events.dateTime')}</Label>
                <Input id="events-first-occurrence" type="datetime-local" value={form.start_time} onChange={e => setForm(f => ({ ...f, start_time: e.target.value }))} />
              </div>
              {form.event_type === 'single' && (
                <div>
                  <Label htmlFor="events-end-date" className="text-xs">{t('cohorts.endDate')}</Label>
                  <Input id="events-end-date" type="datetime-local" value={form.end_time} onChange={e => setForm(f => ({ ...f, end_time: e.target.value }))} />
                </div>
              )}
              <div>
                <Label htmlFor="events-duration" className="text-xs">{t('services.duration')}</Label>
                <Input id="events-duration" type="number" value={form.duration_minutes} onChange={e => setForm(f => ({ ...f, duration_minutes: e.target.value }))} min="15" step="15" />
              </div>
            </div>

            {/* Plats */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label htmlFor="events-location-type" className="text-xs">{t('events.locationType')}</Label>
                <Select value={form.location_type} onValueChange={v => setForm(f => ({ ...f, location_type: v as 'online' | 'physical' | 'hybrid' }))}>
                  <SelectTrigger id="events-location-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="online">{t('events.location.online')}</SelectItem>
                    <SelectItem value="physical">{t('events.location.physical')}</SelectItem>
                    <SelectItem value="hybrid">{t('events.location.hybrid')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="events-location-name" className="text-xs">{t('events.locationName')}</Label>
                <Input id="events-location-name" value={form.location_name} onChange={e => setForm(f => ({ ...f, location_name: e.target.value }))} placeholder={t('events.locationNamePlaceholder')} />
              </div>
              <div>
                <Label htmlFor="events-link-optional" className="text-xs">{t('events.linkOptional')}</Label>
                <Input id="events-link-optional" value={form.location_url} onChange={e => setForm(f => ({ ...f, location_url: e.target.value }))} placeholder="https://..." />
              </div>
            </div>

            {/* Max participants + price */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="events-max-participants" className="text-xs">{t('events.maxParticipants')}</Label>
                <Input id="events-max-participants" type="number" value={form.max_participants} onChange={e => setForm(f => ({ ...f, max_participants: e.target.value }))} min="1" />
              </div>
              <div>
                <Label htmlFor="events-fee" className="text-xs">{t('events.fee')}</Label>
                <Select value={form.price_type} onValueChange={v => setForm(f => ({ ...f, price_type: v as 'free'|'paid'|'donation' }))}>
                  <SelectTrigger id="events-fee"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="free">{t('common.free')}</SelectItem>
                    <SelectItem value="paid">{t('events.paid')}</SelectItem>
                    <SelectItem value="donation">{t('events.donation')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {form.price_type === 'paid' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="events-price" className="text-xs">{t('events.price')}</Label>
                  <div className="relative">
                    <Input
                      id="events-price"
                      type="number"
                      value={form.price_sek}
                      onChange={e => setForm(f => ({ ...f, price_sek: e.target.value }))}
                      min="1"
                      step="1"
                      placeholder="150"
                      className="pr-12"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{t('common.kr')}</span>
                  </div>
                </div>
              </div>
            )}

            {form.price_type === 'donation' && (
              <div>
                <Label htmlFor="events-donation-link" className="text-xs">{t('events.donationLink')}</Label>
                <Input id="events-donation-link" value={form.donation_url} onChange={e => setForm(f => ({ ...f, donation_url: e.target.value }))} placeholder="https://..." />
              </div>
            )}

            <div>
              <Label id="events-description" className="text-xs">{t('common.description')}</Label>
              <RichTextEditor
                labelledBy="events-description"
                key={`desc-${content.lang}`}
                linkLanguage={content.lang}
                content={content.read(form, 'description')}
                onChange={value => setForm(f => content.write(f, 'description', value))}
                placeholder={t('events.descPlaceholder')}
              />
            </div>

            {/* Published */}
            <div className="flex items-center gap-2">
              <Switch id="events-published" checked={form.is_published} onCheckedChange={v => setForm(f => ({ ...f, is_published: v }))} />
              <Label htmlFor="events-published" className="text-sm">{t('common.published')}</Label>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => guard(() => setEditing(null))}>{t('common.cancel')}</Button>
            <Button onClick={handleSave} disabled={saving || !form.title.trim() || !form.start_time}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null}
              {editing === 'new' ? t('common.create') : t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Signups Dialog ─── */}
      <SignupsDialog event={viewingSignups} onClose={() => setViewingSignups(null)} />
    </div>
  );
}

/* ─── Signups Dialog Component ─── */
type Signup = {
  id: string;
  event_date: string;
  payment_status: string;
  amount_paid_cents: number;
  stripe_session_id: string | null;
  withdrawal_consent_at: string | null;
  created_at: string;
  user_id: string;
  name: string | null;
  email: string | null;
};

function SignupsDialog({ event, onClose }: { event: Event | null; onClose: () => void }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState<string | null>(null);

  async function removeSignup(s: Signup) {
    if (!confirm(t('events.confirmRemoveSignup', { name: s.name ?? s.email ?? '—' }))) return;
    setRemoving(s.id);
    const result = await removeEventSignup({ id: s.id });
    setRemoving(null);
    // Also after a refusal: the sign-up may have been paid or removed since the list was fetched.
    queryClient.invalidateQueries({ queryKey: ['admin-signups', event?.id] });
    queryClient.invalidateQueries({ queryKey: ['admin-event-signups'] });
    if (result === 'purchased') toast.error(t('events.signupPurchased'));
    else if (result === 'open_payment') toast.error(t('events.signupOpenPayment'));
    else if (result !== 'removed') toast.error(t('events.removeSignupFailed'));
  }

  const { data: signups = [], isLoading } = useQuery({
    queryKey: ['admin-signups', event?.id],
    queryFn: async () => {
      if (!event) return [];

      // Step 1: fetch signups
      const { data: raw, error } = await supabase
        .from('event_signups')
        .select(`id, event_date, created_at, user_id, ${PURCHASE_COLUMNS}`)
        .eq('event_id', event.id)
        .order('event_date', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) throw error;
      if (!raw || raw.length === 0) return [];

      // Step 2: fetch profiles for these user_ids
      const userIds = [...new Set(raw.map(s => s.user_id))];
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, name, email')
        .in('id', userIds);

      const profileMap = Object.fromEntries((profiles ?? []).map(p => [p.id, p]));

      return raw.map(s => ({
        ...s,
        name: profileMap[s.user_id]?.name ?? null,
        email: profileMap[s.user_id]?.email ?? null,
      })) as Signup[];
    },
    enabled: !!event,
  });

  if (!event) return null;

  // Group by date
  const byDate = signups.reduce<Record<string, Signup[]>>((acc, s) => {
    acc[s.event_date] = [...(acc[s.event_date] ?? []), s];
    return acc;
  }, {});

  const paidCount = signups.filter(s => s.payment_status === 'paid').length;

  return (
    <Dialog open={!!event} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="w-4 h-4" />
            {t('events.signupsTitle', { title: event.title })}
          </DialogTitle>
        </DialogHeader>

        <p className="text-sm text-muted-foreground -mt-2">
          {t('events.confirmedTotal', { count: paidCount })}
        </p>
        <p className="text-xs text-muted-foreground">
          {t('events.signupsRetention', { months: RETENTION.eventMonths })}
        </p>
        {signups.some(isPurchasedSignup) && (
          <p className="text-xs text-muted-foreground">
            <Lock aria-hidden="true" className="inline w-3 h-3 mr-1" />
            {t('events.signupPurchased')}
          </p>
        )}

        {isLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : signups.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">{t('events.noSignups')}</p>
        ) : (
          <div className="space-y-4">
            {Object.entries(byDate).map(([date, list]) => (
              <div key={date}>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                  {new Date(date).toLocaleDateString(localeFor(language), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  <span className="ml-2 font-normal">({t('events.countShort', { count: list.filter(s => s.payment_status === 'paid').length })})</span>
                </p>
                <div className="space-y-1">
                  {list.map(s => (
                    <div key={s.id} className="flex items-center justify-between text-sm border border-border rounded-lg px-3 py-2">
                      <div>
                        <span className="font-medium">{s.name ?? '—'}</span>
                        <span className="text-muted-foreground ml-2">{s.email ?? ''}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 ml-3">
                        {s.payment_status === 'paid' ? (
                          <Badge variant="secondary" className="text-[10px] bg-green-100 text-green-700">
                            {s.amount_paid_cents > 0 ? t('common.amountKr', { amount: s.amount_paid_cents / 100 }) : t('common.free')}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] text-amber-800 dark:text-amber-400">
                            {s.payment_status === 'refunded' ? t('payments.status.refunded') : t('csv.statusPending')}
                          </Badge>
                        )}
                        {isPurchasedSignup(s) ? (
                          <span className="flex h-7 w-7 items-center justify-center text-muted-foreground" title={t('events.signupKept')}>
                            <Lock aria-hidden="true" className="w-3.5 h-3.5" />
                            <span className="sr-only">{t('events.signupKept')}</span>
                          </span>
                        ) : (
                          <Button aria-label={`${t('events.removeSignup')}: ${s.name ?? s.email ?? ''}`}
                            size="icon" variant="ghost" className="h-7 w-7 text-destructive"
                            title={t('events.removeSignup')}
                            disabled={removing === s.id}
                            onClick={() => removeSignup(s)}
                          >
                            {removing === s.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('common.close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
