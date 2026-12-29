import { useTranslation } from 'react-i18next';
import { BLOG_STATUSES, type BlogListFilter, type BlogStatus } from '@/lib/blogListFilter';
import { languageName } from '@/lib/languages';

interface Props {
  value: BlogListFilter;
  onChange: (value: BlogListFilter) => void;
  counts: Record<BlogStatus, number>;
  tags: { id: string; name: string; lang?: string | null }[];
  shown: number;
  total: number;
  /** Are there AI drafts at all? Sites without an AI assistant don't see the choice. */
  hasAiDrafts: boolean;
}

/** Status and tag above the list in Admin → Blog. */
export function BlogListFilterBar({ value, onChange, counts, tags, shown, total, hasAiDrafts }: Props) {
  const { t } = useTranslation('admin');
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-4">
      <div role="group" aria-label={t('blog.filter.status')} className="flex flex-wrap gap-1">
        {BLOG_STATUSES.filter((s) => s !== 'ai' || hasAiDrafts || value.status === 'ai').map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={value.status === status}
            onClick={() => onChange({ ...value, status })}
            className={`rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${value.status === status
              ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-foreground hover:bg-muted'}`}
          >
            {t(`blog.filter.${status}`)} ({counts[status]})
          </button>
        ))}
      </div>
      {tags.length > 0 && (
        <select
          value={value.tagId ?? ''}
          onChange={(e) => onChange({ ...value, tagId: e.target.value || null })}
          aria-label={t('blog.filter.tag')}
          className="max-w-full border border-input rounded-md px-3 py-1.5 text-sm bg-background text-foreground"
        >
          <option value="">{t('blog.filter.anyTag')}</option>
          {tags.map((tag) => <option key={tag.id} value={tag.id}>{tag.lang ? `${tag.name} (${languageName(tag.lang)})` : tag.name}</option>)}
        </select>
      )}
      <p role="status" className="text-xs text-muted-foreground">
        {shown < total && t('blog.filter.shown', { shown, total })}
      </p>
    </div>
  );
}
