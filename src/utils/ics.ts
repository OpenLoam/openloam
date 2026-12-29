import { siteConfig } from '@/config/site';
import i18n from '@/i18n';
import { route } from '@/lib/routes';

/** Strips HTML tags and decodes common entities for ICS DESCRIPTION */
function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\\n')
    .replace(/<\/p>/gi, '\\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();
}

/** Format a Date as YYYYMMDDTHHMMSSZ (UTC) for ICS */
function toICSDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export interface ICSOptions {
  title: string;
  description?: string | null;
  /** timestamptz from DB, e.g. "2026-04-10T13:30:00+00" */
  startTime: string;
  /** YYYY-MM-DD – the specific occurrence date */
  eventDate: string;
  durationMinutes: number;
  locationName?: string | null;
  locationUrl?: string | null;
}

export function downloadICS(opts: ICSOptions): void {
  const { title, description, startTime, eventDate, durationMinutes, locationName, locationUrl } = opts;

  // Combine occurrence date with the time-of-day from startTime (both in UTC)
  const startUTC = new Date(startTime);
  const dateBase = new Date(eventDate + 'T00:00:00Z');

  const dtStart = new Date(Date.UTC(
    dateBase.getUTCFullYear(),
    dateBase.getUTCMonth(),
    dateBase.getUTCDate(),
    startUTC.getUTCHours(),
    startUTC.getUTCMinutes(),
    0,
  ));
  const dtEnd = new Date(dtStart.getTime() + durationMinutes * 60_000);

  const uid = `${Date.now()}-${Math.random().toString(36).slice(2)}@${siteConfig.domain}`;
  const location = locationName ?? locationUrl ?? '';
  // In the visitor's language: the address decides the language when the event is opened later.
  const url = locationUrl ?? `${siteConfig.url}${route('community', i18n.language)}`;
  const desc = description ? stripHtml(description).slice(0, 500) : '';

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${siteConfig.domain}//SE`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${toICSDate(new Date())}`,
    `DTSTART:${toICSDate(dtStart)}`,
    `DTEND:${toICSDate(dtEnd)}`,
    `SUMMARY:${title}`,
    ...(desc ? [`DESCRIPTION:${desc}`] : []),
    ...(location ? [`LOCATION:${location}`] : []),
    `URL:${url}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), {
    href,
    download: `${title.replace(/\s+/g, '-').toLowerCase()}.ics`,
  });
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(href);
}
