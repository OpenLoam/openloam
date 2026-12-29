import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Clock, Eye, Loader2, RotateCcw, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import {
  EMAIL_SOURCES, EMAIL_TYPES, EMPTY_FILTERS, RECIPIENT_TYPES, hasActiveFilters, pageCount,
  type HistoryFilters,
} from '@/lib/emailHistory';
import type { Course } from '@/components/admin/types';
import { EmailPreviewDialog } from './EmailPreviewDialog';
import { fetchSentEmailFull, fetchSentEmailsPage, type SentEmailFull, type SentEmailListRow } from './sentEmails';

const SELECT_CLASS = 'border border-border rounded-lg px-2 py-1.5 text-sm bg-background text-foreground min-w-0';

/** Sent emails with database-side filters and paging. Without `onReuse` there is no form to reuse a mail in. */
export function EmailHistory({ courses, onReuse }: { courses: Course[]; onReuse?: (email: SentEmailFull) => void }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const [filters, setFilters] = useState<HistoryFilters>(EMPTY_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(0);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [reusingId, setReusingId] = useState<string | null>(null);
  const [reuseError, setReuseError] = useState(false);

  // Debounce the free-text search so every keystroke does not hit the database.
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((prev) => (prev.search === searchInput ? prev : { ...prev, search: searchInput }));
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const setFilter = (key: keyof HistoryFilters, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(0);
  };

  const { data, isLoading, isError, isFetching } = useQuery({
    queryKey: ['sent-emails', 'list', filters, page],
    queryFn: () => fetchSentEmailsPage(filters, page),
    placeholderData: keepPreviousData,
  });

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const pages = pageCount(total);
  const sourceSupported = data?.sourceSupported ?? true;
  const courseName = (id: string | null) => (id ? courses.find((c) => c.id === id)?.title ?? t('users.modeCourse') : null);

  const handleReuse = async (row: SentEmailListRow) => {
    setReusingId(row.id);
    setReuseError(false);
    try {
      onReuse?.(await fetchSentEmailFull(row.id));
    } catch {
      setReuseError(true);
    } finally {
      setReusingId(null);
    }
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setSearchInput('');
    setPage(0);
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
        <Clock className="w-4 h-4 text-muted-foreground" />
        {t('email.history')}
        {total > 0 && <span className="text-xs font-normal text-muted-foreground">({total})</span>}
      </h3>

      {/* Filters */}
      <div className="bg-card border border-border rounded-xl p-3 space-y-2">
        <div className="relative">
          <Search className="w-4 h-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={t('email.filters.searchPlaceholder')}
            aria-label={t('email.filters.search')}
            className="pl-8"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select value={filters.type} onChange={(e) => setFilter('type', e.target.value)} className={SELECT_CLASS} aria-label={t('email.type')}>
            <option value="">{t('email.filters.anyType')}</option>
            {EMAIL_TYPES.map((k) => <option key={k} value={k}>{t(`email.types.${k}`)}</option>)}
          </select>
          {sourceSupported && (
            <select value={filters.source} onChange={(e) => setFilter('source', e.target.value)} className={SELECT_CLASS} aria-label={t('email.filters.source')}>
              <option value="">{t('email.filters.anySource')}</option>
              {EMAIL_SOURCES.map((k) => <option key={k} value={k}>{t(`email.sources.${k}`)}</option>)}
            </select>
          )}
          <select value={filters.recipientType} onChange={(e) => setFilter('recipientType', e.target.value)} className={SELECT_CLASS} aria-label={t('email.recipients')}>
            <option value="">{t('email.filters.anyRecipients')}</option>
            {RECIPIENT_TYPES.map((k) => <option key={k} value={k}>{t(`email.recipientTypes.${k}`)}</option>)}
          </select>
          <select value={filters.courseId} onChange={(e) => setFilter('courseId', e.target.value)} className={SELECT_CLASS} aria-label={t('email.filters.course')}>
            <option value="">{t('email.filters.anyCourse')}</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1.5 text-muted-foreground">
            {t('email.filters.from')}
            <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => setFilter('from', e.target.value)} className={SELECT_CLASS} />
          </label>
          <label className="flex items-center gap-1.5 text-muted-foreground">
            {t('email.filters.to')}
            <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilter('to', e.target.value)} className={SELECT_CLASS} />
          </label>
          {hasActiveFilters(filters) || searchInput ? (
            <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs ml-auto" onClick={clearFilters}>
              <X className="w-3.5 h-3.5" />{t('email.filters.clear')}
            </Button>
          ) : null}
        </div>
      </div>

      {isLoading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
      {isError && <p className="text-sm text-destructive">{t('email.historyError')}</p>}
      {reuseError && <p className="text-sm text-destructive">{t('email.reuseError')}</p>}
      {!isLoading && !isError && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">{hasActiveFilters(filters) ? t('email.historyNoMatch') : t('email.historyEmpty')}</p>
      )}

      <div className={`space-y-2 ${isFetching && !isLoading ? 'opacity-60' : ''}`}>
        {rows.map((email) => {
          const course = courseName(email.course_id);
          const sentDate = new Date(email.sent_at).toLocaleString(localeFor(language), {
            year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
          });
          return (
            <div key={email.id} className="bg-card border border-border rounded-xl px-4 py-3 flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-medium text-foreground truncate">{email.subject}</p>
                  {email.email_type && (
                    <span className="shrink-0 text-xs px-1.5 py-0.5 rounded bg-accent/10 text-accent border border-accent/20">
                      {t(`email.types.${email.email_type}`, { defaultValue: email.email_type })}
                    </span>
                  )}
                  {email.source && email.source !== 'manual' && (
                    <span className="shrink-0 text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
                      {t(`email.sources.${email.source}`, { defaultValue: email.source })}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Clock className="w-3 h-3" />{sentDate}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {course
                      ? t('email.historyCourse', { name: course })
                      : t(`email.recipientTypes.${email.recipient_type}`, { defaultValue: email.recipient_type })}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {email.succeeded > 0
                      ? <span className="text-success">✓ {t('email.historySent', { count: email.succeeded })}</span>
                      : null}
                    {email.failed > 0
                      ? <span className="text-destructive ml-1">✗ {t('email.historyFailed', { count: email.failed })}</span>
                      : null}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button variant="ghost" size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setPreviewId(email.id)} title={t('email.previewTitle')}>
                  <Eye className="w-3.5 h-3.5" />
                  {t('email.preview')}
                </Button>
                {onReuse && <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => handleReuse(email)}
                  disabled={reusingId === email.id}
                  title={t('email.reuseTitle')}
                >
                  {reusingId === email.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                  {t('email.reuse')}
                </Button>}
              </div>
            </div>
          );
        })}
      </div>

      {total > 0 && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <Button variant="outline" size="sm" className="h-8 gap-1" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
            <ChevronLeft className="w-3.5 h-3.5" />{t('email.pagePrev')}
          </Button>
          <span>{t('email.pageOf', { page: page + 1, pages })}</span>
          <Button variant="outline" size="sm" className="h-8 gap-1" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
            {t('email.pageNext')}<ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      )}

      <EmailPreviewDialog emailId={previewId} onClose={() => setPreviewId(null)} />
    </div>
  );
}
