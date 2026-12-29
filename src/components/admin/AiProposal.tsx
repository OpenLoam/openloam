import { useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, Sparkles } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AiDraftFilms } from '@/components/admin/AiDraftMark';
import { BLOCK_REGISTRY } from '@/components/blocks/registry';
import { useLanguage } from '@/hooks/useLanguage';
import type { AiDraftKind } from '@/lib/aiDrafts';
import { deleteAiProposal, isOutdated, type AiProposal } from '@/lib/aiProposals';
import { localeFor } from '@/lib/formatDate';
import { languageName } from '@/lib/languages';
import { diffBlocks, diffLines, htmlLines, losesLook, newFilms, type BlockChange, type DiffLine, type FieldChange } from '@/lib/proposalDiff';

/** In a list: an AI assistant proposes a change to this page or post. */
export function AiProposalBadge({ count }: { count: number | undefined }) {
  const { t } = useTranslation('admin');
  if (!count) return null;
  return (
    <Badge variant="outline" className="text-xs shrink-0 gap-1 border-primary text-foreground">
      <Sparkles className="w-3 h-3" aria-hidden="true" />{t('aiProposals.badge', { count })}
    </Badge>
  );
}

/** Above a list when it could not be checked. */
export function AiProposalsFailed({ failed }: { failed: boolean }) {
  const { t } = useTranslation('admin');
  return failed ? <p role="alert" className="text-sm text-destructive">{t('aiProposals.failed')}</p> : null;
}

/** Fields that the block's form has another label for (BlockForm.tsx). */
const LABELS: Record<string, string> = { 'features.items': 'featureItems', 'quotes.items': 'quoteItems', 'video.title': 'videoTitle', 'hero.image': 'heroImage' };

const Warning = ({ children }: { children: ReactNode }) => (
  <p className="flex items-start gap-2 text-sm">
    <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" /><span>{children}</span>
  </p>
);

/** Removed and added lines, with the unchanged ones around them folded. */
function Lines({ lines }: { lines: DiffLine[] }) {
  const { t } = useTranslation('admin');
  const shown = lines.map((l, i) => l.kind !== 'same' || lines[i - 1]?.kind === 'added' || lines[i - 1]?.kind === 'removed' || (lines[i + 1] && lines[i + 1].kind !== 'same'));
  return (
    <div className="max-h-96 overflow-auto rounded border border-border bg-background text-sm" tabIndex={0} role="group" aria-label={t('aiProposals.lines')}>
      {lines.map((l, i) => {
        if (!shown[i]) return i > 0 && !shown[i - 1] ? null : <p key={i} className="px-2 text-muted-foreground" aria-hidden="true">…</p>;
        if (l.kind === 'same') return <p key={i} className="px-2 py-0.5 break-words text-muted-foreground">{l.text}</p>;
        const Tag = l.kind === 'removed' ? 'del' : 'ins';
        return (
          <p key={i} className={`px-2 py-0.5 break-words ${l.kind === 'removed' ? 'bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100' : 'bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-100'}`}>
            <span aria-hidden="true">{l.kind === 'removed' ? '− ' : '+ '}</span>
            <span className="sr-only">{t(l.kind === 'removed' ? 'aiProposals.before' : 'aiProposals.after')}: </span>
            <Tag className={l.kind === 'removed' ? '' : 'no-underline'}>{l.text}</Tag>
          </p>
        );
      })}
    </div>
  );
}

function Field({ label, before, after, looks }: { label: string; before: string; after: string; looks?: boolean }) {
  const { t } = useTranslation('admin');
  const lines = diffLines(before, after);
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">{label}</p>
      {lines.some((l) => l.kind !== 'same') ? <Lines lines={lines} /> : <p className="text-sm text-muted-foreground">{t('aiProposals.onlyFormatting')}</p>}
      {looks && <Warning>{t('aiProposals.losesLook')}</Warning>}
    </div>
  );
}

function BlockItem({ change }: { change: BlockChange }) {
  const { t } = useTranslation('admin');
  const name = change.type && BLOCK_REGISTRY[change.type] ? t(`pages.blocks.${change.type}`) : t('aiProposals.unknownBlock', { type: change.rawType });
  const label = (f: FieldChange) => (f.kind === 'section' ? `${t('pages.section.title')}: ${t(`pages.section.${f.name.slice('section.'.length)}`)}`
    : change.type?.startsWith('campaign') ? f.name : t(`pages.fields.${LABELS[`${change.type}.${f.name}`] ?? f.name}`));
  const value = (f: FieldChange, v: string) => {
    if (f.kind === 'section') {
      const key = f.name.slice('section.'.length);
      return v ? t(`pages.section.options.${key.startsWith('space') ? 'space' : key}.${v}`) : t('pages.options.align.standard');
    }
    return f.kind === 'choice' && v ? t(`pages.options.${f.name}.${v}`, { defaultValue: v }) : v;
  };
  return (
    <li className={`rounded-lg border p-3 space-y-2 ${change.kind === 'removed' ? 'border-destructive' : 'border-border'}`}>
      <p className="text-sm font-medium">
        <Badge variant={change.kind === 'removed' ? 'destructive' : 'secondary'} className="mr-2">{t(`aiProposals.kinds.${change.kind}`)}</Badge>
        {name}
        {change.moved && change.kind === 'changed' && <span className="text-muted-foreground font-normal"> · {t('aiProposals.kinds.moved')}</span>}
      </p>
      {change.warnings.map((w) => <Warning key={w}>{t(`aiProposals.warnings.${w}`)}</Warning>)}
      {change.revealed.length > 0 && <Lines lines={change.revealed.map((text) => ({ kind: 'added', text }))} />}
      {change.fields.length > 0 && (change.kind === 'changed'
        ? change.fields.map((f) => <Field key={f.name} label={label(f)} before={value(f, f.before)} after={value(f, f.after)} looks={f.losesLook} />)
        : (
          <details open={change.kind === 'added'}>
            <summary className="text-sm cursor-pointer">{t('aiProposals.content')}</summary>
            <div className="mt-2 space-y-2">{change.fields.map((f) => <Field key={f.name} label={label(f)} before={value(f, f.before)} after={value(f, f.after)} />)}</div>
          </details>
        ))}
    </li>
  );
}

/** Everything that differs between what is saved now (or the page it was made from) and the proposal. */
function Changes({ current, content }: { current: Record<string, unknown>; content: Record<string, unknown> }) {
  const { t } = useTranslation('admin');
  const blocks = useMemo(() => ('blocks' in content ? diffBlocks(current.blocks, content.blocks) : []), [current, content]);
  const films = useMemo(() => ('blocks' in content ? newFilms(current.blocks, content.blocks) : []), [current, content]);
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const fields = ['title', 'excerpt', 'seo_title', 'seo_description'].filter((k) => k in content && text(current[k]) !== text(content[k]));
  const body = 'body' in content && text(current.body) !== text(content.body);
  if (!fields.length && !body && !blocks.length) return <p className="text-sm">{t('aiProposals.nothing')}</p>;
  return (
    <div className="space-y-3">
      {films.length > 0 && <AiDraftFilms films={films} proposal />}
      {fields.map((k) => <Field key={k} label={t(`aiProposals.fields.${k}`)} before={text(current[k])} after={text(content[k])} />)}
      {body && <Field label={t('aiProposals.fields.body')} before={htmlLines(current.body)} after={htmlLines(content.body)} looks={losesLook(current.body, content.body)} />}
      {blocks.length > 0 && <ul className="space-y-2" aria-label={t('aiProposals.blocks')}>{blocks.map((c, i) => <BlockItem key={i} change={c} />)}</ul>}
    </div>
  );
}

/**
 * In an editor: a proposed change from an AI assistant, next to what is saved. Apply only fills in the editor; saving
 * and publishing are the editor's own, with its checks. Nothing is applied over changes that are not saved.
 */
export function AiProposalPanel({
  kind, proposal, isLoading, isError, waiting, current, compareWith, versionExists = false, dirty, saving, applied, onApply, onDiscarded, children,
}: {
  kind: AiDraftKind;
  /** null = it is gone. */
  proposal: AiProposal | null | undefined;
  isLoading: boolean;
  isError: boolean;
  /** How many there are for this page, with this one. */
  waiting: number;
  /** What is saved now, or, for a version that does not exist yet, the page that the proposal was made from. */
  current: Record<string, unknown>;
  /** Set when `current` is a page in another language: that language. */
  compareWith?: string;
  /** The proposal was made as a new language version, without this page, which exists now. */
  versionExists?: boolean;
  dirty: boolean;
  /** A save is under way: what it saves is not the proposal. */
  saving: boolean;
  applied: boolean;
  onApply: (proposal: AiProposal) => void;
  onDiscarded: (id: string) => void;
  /** A preview, shown before it is applied. */
  children?: ReactNode;
}) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const frame = (content: ReactNode) => (
    <section aria-labelledby="ai-proposal-title" className="space-y-3 rounded-lg border border-primary bg-muted p-4">
      <h3 id="ai-proposal-title" className="flex items-center gap-2 text-sm font-semibold">
        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />{t('aiProposals.title')}
      </h3>
      {content}
    </section>
  );
  if (applied) return frame(<p role="status" className="text-sm">{t('aiProposals.applied')}</p>);
  if (isLoading) return frame(<Loader2 className="w-4 h-4 animate-spin" aria-label={t('aiProposals.loading')} />);
  if (isError) return frame(<p role="alert" className="text-sm text-destructive">{t('aiProposals.loadFailed')}</p>);
  if (!proposal) return frame(<p className="text-sm">{t('aiProposals.gone')}</p>);

  const languageIn = (code: unknown) => languageName(String(code));
  const outdated = versionExists || isOutdated(proposal, current);
  const discard = async () => {
    setBusy(true);
    try {
      await deleteAiProposal(proposal.id);
      onDiscarded(proposal.id);
      toast.success(t('aiProposals.discarded'));
      await queryClient.invalidateQueries({ queryKey: [kind === 'blog' ? 'admin-blog-posts' : 'admin-pages'] });
    } catch (e) {
      toast.error(t('aiProposals.discardFailed', { message: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };
  const when = new Intl.DateTimeFormat(localeFor(language), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(proposal.at));
  return frame(
    <>
      <p className="text-sm">{t('aiProposals.intro')}</p>
      <p className="text-xs text-muted-foreground">{t('aiProposals.from', { name: proposal.keyName, date: when })}{waiting > 1 && ` · ${t('aiProposals.waiting', { count: waiting })}`}</p>
      {proposal.note && <blockquote className="border-l-2 border-primary pl-3 text-sm whitespace-pre-line break-words">{proposal.note}</blockquote>}
      {versionExists ? <Warning>{t('aiProposals.versionExists', { from: languageIn(proposal.base.lang) })}</Warning>
        : outdated && <Warning>{t(compareWith ? 'aiProposals.sourceOutdated' : 'aiProposals.outdated', { from: languageIn(compareWith) })}</Warning>}
      {compareWith && <p className="text-sm">{t('aiProposals.newVersion', { from: languageIn(compareWith), language: languageIn(proposal.lang) })}</p>}
      <Changes current={current} content={proposal.content} />
      {children}
      {dirty && <p className="text-sm">{t('aiProposals.saveFirst')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={dirty || saving || busy} onClick={() => onApply(proposal)}>
          {t(outdated && !compareWith ? 'aiProposals.applyAnyway' : 'aiProposals.apply')}
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={busy}>{t('aiProposals.discard')}</Button></AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('aiProposals.discardTitle')}</AlertDialogTitle>
              <AlertDialogDescription>{t('aiProposals.discardDesc')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction onClick={() => void discard()}>{t('aiProposals.discard')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </>,
  );
}
