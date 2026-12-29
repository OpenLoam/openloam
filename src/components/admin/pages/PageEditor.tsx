import { useDesignTokens } from '@/hooks/useDesignTokens';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowLeft, GripVertical, Copy, Trash2, Plus, AlertTriangle, AlertCircle, ExternalLink, Loader2, ChevronDown, Undo2, Redo2,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { BLOCK_GROUPS } from '@/lib/blocks/defs';
import { useModules } from '@/hooks/useModules';
import { useUndoHistory } from '@/hooks/useUndoHistory';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { redo, sameJson, undo } from '@/lib/undoHistory';
import { undoShortcut } from '@/lib/undoShortcut';
import { changedBlockId, typedFieldKey } from '@/lib/blocks/editorHistory';
import { isSystemPageKey, systemPagePath, SYSTEM_PAGES, type SystemPageKey } from '@/lib/blocks/systemPages';
import { BLOCKS_VERSION,
  parseBlocksDoc, sanitizeBlocksDoc, collectIssues, hasBlockingIssues, createBlock, cloneBlock, blockFilms,
  EMPTY_DOC, type Block, type BlocksDoc, type PageIssue, type ParseWarning,
} from '@/lib/blocks/parse';
import { blockPagePath, slugify, SLUG_RE } from '@/lib/blocks/paths';
import { BLOCK_REGISTRY } from '@/components/blocks/registry';
import { BlockRenderer } from '@/components/blocks/BlockRenderer';
import { BlockForm, SectionStyleControls } from './BlockForm';
import { LinkLanguageContext } from '@/components/admin/links/linkLanguage';
import { blockLinks } from '@/lib/blocks/blockLinks';
import { useLinkChecks } from '@/hooks/useLinkTargets';
import { useSettled } from '@/hooks/useSettled';
import { PreviewFrame } from './PreviewFrame';
import { ConvertLegalToText } from './ConvertLegalToText';
import { AiDraftFilms, AiDraftNotice } from '@/components/admin/AiDraftMark';
import { AiProposalPanel } from '@/components/admin/AiProposal';
import { useAiDrafts } from '@/hooks/useAiDrafts';
import { useAiProposal } from '@/hooks/useAiProposals';
import { deleteAiProposal, type AiProposal, type AiProposalMark } from '@/lib/aiProposals';
import { fetchAiDrafts, isUnreadAiDraft } from '@/lib/aiDrafts';
import type { LegalTextProps } from '@/components/blocks/LegalTextBlock';
import { SYSTEM_PAGES_QUERY_KEY } from '@/hooks/useSystemPage';
import { useCampaign } from '@/hooks/useCampaign';
import { CampaignContext, localizedCampaign } from '@/components/campaign/campaignContext';
import { campaignPath } from '@/lib/blocks/campaignPages';
import { languageName, pageLanguages, type AppLanguage } from '@/lib/languages';
import { useLanguages } from '@/hooks/useLanguages';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';

type Meta = {
  title: string; slug: string; lang: AppLanguage;
  seo_title: string; seo_description: string; og_image_url: string;
};
type Status = 'draft' | 'published';

const EMPTY_META: Meta = { title: '', slug: '', lang: 'en', seo_title: '', seo_description: '', og_image_url: '' };

/** What undo/redo covers: everything that is edited and saved here, except the published status. */
type PageState = { meta: Meta; doc: BlocksDoc };
const EMPTY_STATE: PageState = { meta: EMPTY_META, doc: EMPTY_DOC };
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** What an AI proposal can change, as it is saved. */
type SavedFields = Record<'title' | 'seo_title' | 'seo_description' | 'blocks', unknown>;
/** The page in another language that a proposed new language version was made from. */
export type VersionSource = SavedFields & { slug: string; lang: string; system_key?: string | null; og_image_url: string | null };
const savedFields = (row: SavedFields): SavedFields => ({ title: row.title, seo_title: row.seo_title, seo_description: row.seo_description, blocks: row.blocks });
const NO_PROPOSALS: AiProposalMark[] = [];

/** Saves under way per page. An editor opened again meanwhile waits for them, so it never starts from the old row. */
const pendingSaves = new Map<string, Promise<unknown>>();
let openings = 0;

/** Short summary of the block in the list: the first filled-in text field. */
function summary(block: Block): string {
  for (const key of ['title', 'heading', 'question', 'caption', 'buttonLabel', 'alt', 'url']) {
    const v = block.props[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  const html = block.props.html;
  if (typeof html === 'string') return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return '';
}

function SortableBlockRow({
  block, selected, issues, moduleOff, onSelect, onDuplicate, onDelete,
}: {
  block: Block; selected: boolean; issues: PageIssue[]; moduleOff: boolean;
  onSelect: () => void; onDuplicate: () => void; onDelete: () => void;
}) {
  const { t } = useTranslation('admin');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id });
  const ui = BLOCK_REGISTRY[block.type];
  const Icon = ui.icon;
  const label = t(`pages.blocks.${block.type}`);
  const hasError = issues.some((i) => i.severity === 'error');
  const text = summary(block);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      className={`flex items-center gap-2 rounded-lg border px-2 py-2 bg-card ${selected ? 'border-primary ring-1 ring-primary' : 'border-border'}`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={t('pages.editor.dragHandle', { block: label })}
        className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground touch-none p-1"
      >
        <GripVertical className="w-4 h-4" />
      </button>
      <button type="button" onClick={onSelect} aria-pressed={selected} className="flex-1 min-w-0 flex items-center gap-2 text-left">
        <Icon className="w-4 h-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-sm font-medium">{label}</span>
          {text && <span className="block text-xs text-muted-foreground truncate">{text}</span>}
          {moduleOff && <span className="block text-xs text-amber-800">{t('pages.editor.moduleOffHint')}</span>}
        </span>
        {issues.length > 0 && (
          hasError
            ? <AlertCircle className="w-4 h-4 shrink-0 text-destructive" aria-label={t('pages.editor.hasErrors')} />
            : <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" aria-label={t('pages.editor.hasWarnings')} />
        )}
      </button>
      <Button type="button" variant="ghost" size="sm" onClick={onDuplicate} title={t('pages.editor.duplicate')}>
        <Copy className="w-4 h-4" /><span className="sr-only">{t('pages.editor.duplicate')} {label}</span>
      </Button>
      <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onDelete} title={t('pages.editor.remove')}>
        <Trash2 className="w-4 h-4" /><span className="sr-only">{t('pages.editor.remove')} {label}</span>
      </Button>
    </li>
  );
}

/**
 * The editor for a block page: metadata, block list (drag to reorder, also with
 * keyboard), form per block, section style and a preview alongside.
 * Publishing is blocked by errors (e.g. an image without alt text); the database has the same
 * guard for alt text in a trigger.
 */
export function PageEditor({ pageId, onClose, proposals = NO_PROPOSALS, source }: {
  pageId: string | null;
  onClose: () => void;
  /** Changes to this page that an AI assistant proposes, latest first. */
  proposals?: AiProposalMark[];
  /** With `pageId` null: the page does not exist in the proposal's language, and is made from this one. */
  source?: VersionSource;
}) {
  const { t } = useTranslation('admin');
  const { tokens } = useDesignTokens();
  const queryClient = useQueryClient();
  const [id, setId] = useState<string | null>(pageId);
  const { enabled } = useLanguages();
  const { defaultLanguage, isSettled: defaultLanguageSettled } = useDefaultLanguage();
  const { history, edit, undo: undoStep, redo: redoStep, endGroup, reset, replace } = useUndoHistory<PageState>(EMPTY_STATE);
  const { meta, doc } = history.present;
  const [status, setStatus] = useState<Status>('draft');
  const [warnings, setWarnings] = useState<ParseWarning[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** The last saved version. Unsaved changes are found by comparing with it, so undo works across a save. */
  const [saved, setSaved] = useState<PageState>(EMPTY_STATE);
  /** Counts undo/redo: tells the block form to read its values again. */
  const [formRevision, setFormRevision] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(!pageId);
  const [saving, setSaving] = useState(false);
  const [systemKey, setSystemKey] = useState<SystemPageKey | null>(null);
  /** Campaign page: the campaign blocks show this campaign in the preview. */
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const { isEnabled } = useModules();
  const { drafts: aiDrafts, failed: aiDraftsFailed } = useAiDrafts('page');

  /** What is saved now, to compare a proposal with. */
  const [current, setCurrent] = useState<SavedFields | null>(source ? savedFields(source) : null);
  /** Proposals that have been saved or discarded here. */
  const [handled, setHandled] = useState<string[]>([]);
  /** The proposal that has been loaded into the editor: the state before it, and the state that Apply made. */
  const [applied, setApplied] = useState<{ id: string; before: PageState; state: PageState } | null>(null);
  // It counts while what is in the editor was built on the state from Apply. When neither state is left in the
  // history (it has a limit), so many edits have been made since that both have fallen off its start.
  const inUse = applied ? [...history.past, history.present] : [];
  const canRedo = !!applied && history.future.includes(applied.state);
  const isApplied = !!applied && (inUse.includes(applied.state) || (!canRedo && !inUse.includes(applied.before)));
  // Undone, and then something else was written: it cannot come back by itself, so it is waiting again for good.
  useEffect(() => { if (applied && !isApplied && !canRedo) setApplied(null); }, [applied, isApplied, canRedo]);
  const waiting = proposals.filter((p) => !handled.includes(p.id));
  const mark = waiting.find((p) => p.id === applied?.id) ?? waiting[0] ?? null;
  const { data: proposal, isLoading: proposalLoading, isError: proposalFailed } = useAiProposal('page', mark?.id ?? null);
  const [showProposal, setShowProposal] = useState(true);

  // A cache entry of its own per opening: an editor never starts from a copy that was read before the last save.
  const [opening] = useState(() => { openings += 1; return openings; });
  const { data: row, isLoading } = useQuery({
    queryKey: ['admin-page', pageId, opening],
    enabled: !!pageId,
    queryFn: async () => {
      await pendingSaves.get(pageId!);
      const { data, error } = await supabase.from('pages').select('*').eq('id', pageId!).single();
      if (error) throw error;
      return data;
    },
    staleTime: Infinity,
    gcTime: 0,
  });

  const dirty = useMemo(() => !sameJson(history.present, saved), [history.present, saved]);
  const loaded = useRef(false);
  /** The version that was opened; null after the first save, when an AI assistant can no longer change the draft. */
  const openedVersion = useRef<string | null>(null);
  /** The version that is saved now. A proposal is never saved over another one. */
  const savedVersion = useRef<string | null>(null);

  // A new page starts in the site's default language.
  useEffect(() => {
    if (pageId || source || loaded.current || !defaultLanguageSettled) return;
    loaded.current = true;
    const state: PageState = { meta: { ...EMPTY_META, lang: defaultLanguage }, doc: EMPTY_DOC };
    replace(EMPTY_STATE, state);
    setSaved(state);
  }, [pageId, source, defaultLanguage, defaultLanguageSettled, replace]);

  useEffect(() => {
    if (!source || !mark || loaded.current) return;
    loaded.current = true;
    const state: PageState = { meta: { ...EMPTY_META, slug: source.slug, lang: mark.lang, og_image_url: source.og_image_url ?? '' }, doc: EMPTY_DOC };
    setSystemKey(isSystemPageKey(source.system_key) ? source.system_key : null);
    reset(state);
    setSaved(state);
  }, [source, mark, reset]);

  useEffect(() => {
    // Read once. After that the editor's own state is the newest, also after a save.
    if (!row || loaded.current) return;
    loaded.current = true;
    const m: Meta = {
      title: row.title, slug: row.slug, lang: row.lang,
      seo_title: row.seo_title ?? '', seo_description: row.seo_description ?? '', og_image_url: row.og_image_url ?? '',
    };
    const parsed = parseBlocksDoc(row.blocks);
    const state: PageState = { meta: m, doc: parsed.doc };
    setStatus(row.status === 'published' ? 'published' : 'draft');
    const key = (row as { system_key?: unknown }).system_key;
    setSystemKey(isSystemPageKey(key) ? key : null);
    openedVersion.current = row.updated_at ?? null;
    savedVersion.current = openedVersion.current;
    setCurrent(savedFields(row));
    setCampaignId((row as { campaign_id?: string | null }).campaign_id ?? null);
    reset(state);
    setWarnings(parsed.warnings);
    setSelectedId(parsed.doc.blocks[0]?.id ?? null);
    setSaved(state);
  }, [row, reset]);

  const native = !!systemKey && SYSTEM_PAGES[systemKey].native;
  const isCampaign = !!campaignId;
  const { data: campaign, isError: campaignError } = useCampaign(campaignId ? { id: campaignId } : null, true);
  // Links to the site's own pages that no longer work. Not checked anew for every letter typed.
  const linkedDoc = useSettled(doc);
  const links = useMemo(() => linkedDoc.blocks.flatMap((block) => blockLinks(block).map((href) => ({ block, href }))), [linkedDoc]);
  const checkHref = useLinkChecks(useMemo(() => links.map((l) => l.href), [links]));
  const issues = useMemo(() => {
    const broken = new Map(links.filter((l) => checkHref(l.href)?.problem).map((l) => [l.block.id, l.block.type]));
    return [
      ...collectIssues(doc, undefined, { native, campaign: isCampaign }),
      ...[...broken].map(([blockId, type]): PageIssue => ({ blockId, type, code: 'linkBroken', severity: 'warning' })),
    ];
  }, [doc, native, isCampaign, links, checkHref]);
  const hasPageContent = doc.blocks.some((b) => b.type === 'pageContent');
  const metaErrors = useMemo(() => {
    const e: string[] = [];
    if (!meta.title.trim()) e.push('titleMissing');
    if (!SLUG_RE.test(meta.slug)) e.push('slugInvalid');
    if (meta.og_image_url && !/^https?:\/\//i.test(meta.og_image_url)) e.push('ogImageInvalid');
    return e;
  }, [meta]);
  const blocking = hasBlockingIssues(issues) || metaErrors.length > 0;

  const guard = useUnsavedGuard(dirty);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /** `typedIn`: the block that a form edit belongs to. Typing in one of its fields becomes one undo step. */
  const setBlocks = useCallback((fn: (blocks: Block[]) => Block[], typedIn?: string) => {
    const find = (s: PageState) => s.doc.blocks.find((b) => b.id === typedIn);
    edit((s) => ({ ...s, doc: { v: BLOCKS_VERSION, blocks: fn(s.doc.blocks) } }),
      typedIn ? (before, after) => typedFieldKey(find(before), find(after)) : null);
  }, [edit]);

  const step = useCallback((direction: 'undo' | 'redo') => {
    const next = (direction === 'undo' ? undo : redo)(history);
    if (next === history) return;
    (direction === 'undo' ? undoStep : redoStep)();
    setFormRevision((n) => n + 1);
    // Show what changed, otherwise the change could happen out of sight.
    const { doc: before, meta: metaBefore } = history.present;
    const { doc: after, meta: metaAfter } = next.present;
    const changed = changedBlockId(before.blocks, after.blocks);
    setSelectedId((current) => changed ?? (after.blocks.some((b) => b.id === current) ? current : null));
    if (!sameJson(metaBefore, metaAfter)) setSettingsOpen(true);
  }, [history, undoStep, redoStep]);

  const root = useRef<HTMLDivElement>(null);
  const onShortcut = useCallback((e: KeyboardEvent) => {
    const direction = undoShortcut(e);
    if (!direction) return;
    // Focus in a dialog or menu (drawn outside the editor): the shortcut is not meant for the page.
    const target = e.target as Element | null;
    const inPreview = !!target && target.ownerDocument !== document;
    if (!inPreview && target !== document.body && !root.current?.contains(target)) return;
    e.preventDefault();
    step(direction);
  }, [step]);
  useEffect(() => {
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [onShortcut]);

  // The preview must not take the mouse during a drag. Without blocks the list is gone, and with it the end of the drag.
  const [dragging, setDragging] = useState(false);
  useEffect(() => { if (!doc.blocks.length) setDragging(false); }, [doc.blocks.length]);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(false);
    if (!over || active.id === over.id) return;
    setBlocks((bs) => {
      const from = bs.findIndex((b) => b.id === active.id);
      const to = bs.findIndex((b) => b.id === over.id);
      // Undone while it was being dragged.
      return from < 0 || to < 0 ? bs : arrayMove(bs, from, to);
    });
  };

  const addBlock = (type: string) => {
    const block = createBlock(type);
    setBlocks((bs) => {
      const i = bs.findIndex((b) => b.id === selectedId);
      const next = [...bs];
      next.splice(i < 0 ? bs.length : i + 1, 0, block);
      return next;
    });
    setSelectedId(block.id);
  };

  const updateProps = useCallback((blockId: string, props: Record<string, unknown>) => {
    setBlocks((bs) => bs.map((b) => (b.id === blockId ? { ...b, props } : b)), blockId);
  }, [setBlocks]);

  const selected = doc.blocks.find((b) => b.id === selectedId) ?? null;

  /** "Convert to text": the legal template block becomes a text block with today's text (same id and section style). */
  const convertLegalToText = useCallback((blockId: string, html: string) => {
    setBlocks((bs) => bs.map((b) => (b.id === blockId ? { ...b, type: 'text', props: { html } } : b)));
  }, [setBlocks]);

  // Campaign hero: show what the fields override, so it is clear the campaign itself is not changed here.
  const heroHints = useMemo(() => {
    if (!campaign) return undefined;
    const loc = localizedCampaign(campaign, meta.lang);
    const none = t('pages.fields.campaignCurrentNone');
    return {
      title: t('pages.fields.campaignCurrentTitle', { value: loc.title || none }),
      subtitle: t('pages.fields.campaignCurrentSubtitle', { value: loc.description?.trim() || none }),
    };
  }, [campaign, meta.lang, t]);
  const onSelectedChange = useCallback(
    (props: Record<string, unknown>) => { if (selectedId) updateProps(selectedId, props); },
    [selectedId, updateProps],
  );

  const applyProposal = (p: AiProposal) => {
    const text = (v: unknown) => (typeof v === 'string' ? v : '');
    const parsed = parseBlocksDoc(p.content.blocks);
    const before = history.present;
    const state: PageState = {
      meta: { ...before.meta, title: text(p.content.title), seo_title: text(p.content.seo_title), seo_description: text(p.content.seo_description) },
      doc: parsed.doc,
    };
    setApplied({ id: p.id, before, state });
    // One step, so that undo takes the whole proposal away again.
    edit(() => state);
    setWarnings(parsed.warnings);
    setFormRevision((n) => n + 1);
    setSelectedId(parsed.doc.blocks[0]?.id ?? null);
  };
  const proposedBlocks = useMemo(() => (proposal && !isApplied ? parseBlocksDoc(proposal.content.blocks).doc.blocks : null), [proposal, isApplied]);

  const setMetaField = <K extends keyof Meta>(key: K, value: Meta[K]) => {
    edit((s) => {
      const next = { ...s.meta, [key]: value };
      // A new page's address follows the title until it is changed by hand.
      if (key === 'title' && !id && s.meta.slug === slugify(s.meta.title)) next.slug = slugify(String(value));
      return { ...s, meta: next };
    }, key === 'lang' ? null : `meta:${key}`);
  };

  const save = async (nextStatus: Status) => {
    if (nextStatus === 'published' && blocking) {
      toast.error(t('pages.editor.publishBlocked'));
      return;
    }
    if (metaErrors.includes('titleMissing') || metaErrors.includes('slugInvalid')) {
      toast.error(t(`pages.issues.${metaErrors[0]}`));
      return;
    }
    setSaving(true);
    // Edits made while the page is being saved become steps after the saved version.
    endGroup();
    const sent = history.present;
    const clean = sanitizeBlocksDoc(doc);
    const payload = {
      title: meta.title.trim(),
      slug: meta.slug,
      lang: meta.lang,
      status: nextStatus,
      seo_title: meta.seo_title.trim() || null,
      seo_description: meta.seo_description.trim() || null,
      og_image_url: meta.og_image_url.trim() || null,
      blocks: clean as unknown as Json,
    };
    // Never over a version that is newer than the one opened here: the assistant may still change its draft.
    let version: string | null = null;
    const update = async (pageId: string) => {
      if (openedVersion.current && status !== 'published') {
        const marks = await fetchAiDrafts('page').catch(() => null);
        if (isUnreadAiDraft({ id: pageId }, marks)) version = openedVersion.current;
      }
      // The proposal was compared with this version, so it may not replace a newer one.
      if (isApplied) version = savedVersion.current;
      const query = supabase.from('pages').update(payload).eq('id', pageId);
      return (version ? query.eq('updated_at', version) : query).select('id, updated_at').single();
    };
    const send = async () => (id
      ? update(id)
      : supabase.from('pages').insert({ ...payload, ...(systemKey ? { system_key: systemKey } : {}) }).select('id, updated_at').single());
    const request = send();
    // Never rejects: a failed save must not stop the page from being opened again.
    const settled = request.then(() => undefined, () => undefined);
    if (id) pendingSaves.set(id, settled);
    const res = await request.finally(() => { if (id && pendingSaves.get(id) === settled) pendingSaves.delete(id); });
    setSaving(false);
    if (res.error) {
      const e = res.error as { code?: string; hint?: string; message: string };
      if (version && e.code === 'PGRST116') toast.error(t(isApplied ? 'aiProposals.changedMeanwhile' : 'aiDrafts.changedMeanwhile'), { duration: 15000 });
      else if (e.code === '23505') toast.error(t(source ? 'aiProposals.versionTaken' : 'pages.editor.slugTaken'), { duration: 15000 });
      else if (e.hint === 'image_alt_missing') toast.error(t('pages.issues.imageAltMissing'));
      else toast.error(t('pages.editor.saveError', { message: e.message }));
      return;
    }
    openedVersion.current = null;
    savedVersion.current = res.data.updated_at ?? null;
    setCurrent(savedFields(payload));
    // As it was when the save started.
    const used = applied && isApplied ? applied.id : null;
    if (used) setHandled((ids) => [...ids, used]);
    if (applied) setApplied(null);
    setId(res.data.id);
    setStatus(nextStatus);
    setWarnings([]);
    const stored: PageState = { meta: sent.meta, doc: clean };
    replace(sent, stored);
    setSaved(stored);
    if (used) await deleteAiProposal(used).catch((e: Error) => toast.error(t('aiProposals.discardFailed', { message: e.message })));
    queryClient.invalidateQueries({ queryKey: ['admin-pages'] });
    queryClient.invalidateQueries({ queryKey: ['block-page'] });
    queryClient.invalidateQueries({ queryKey: [SYSTEM_PAGES_QUERY_KEY] });
    queryClient.invalidateQueries({ queryKey: ['campaign-pages'] });
    toast.success(t(nextStatus === 'published' ? 'pages.editor.published' : 'pages.editor.saved'));
  };

  if (pageId && isLoading) {
    return <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
  }

  const issuesFor = (blockId: string) => issues.filter((i) => i.blockId === blockId);
  const selectedIssues = selected ? issuesFor(selected.id) : [];
  const publicPath = systemKey
    ? systemPagePath(systemKey, meta.lang)
    : isCampaign
      ? (campaign ? `${campaignPath(campaign.slug, meta.lang)}?preview=1` : '')
      : blockPagePath(meta.slug, meta.lang);
  const pageIssues = issues.filter((i) => !i.blockId);
  const previewed = showProposal && proposedBlocks ? proposedBlocks : doc.blocks;

  const historyButtons = [
    { direction: 'undo', Icon: Undo2, enabled: history.past.length > 0, keys: isMac ? '⌘Z' : 'Ctrl+Z', aria: isMac ? 'Meta+Z' : 'Control+Z' },
    { direction: 'redo', Icon: Redo2, enabled: history.future.length > 0, keys: isMac ? '⇧⌘Z' : 'Ctrl+Shift+Z', aria: isMac ? 'Meta+Shift+Z' : 'Control+Shift+Z' },
  ] as const;

  return (
    <div ref={root} className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => guard(onClose)}>
          <ArrowLeft className="w-4 h-4 mr-1" /> {t('pages.editor.back')}
        </Button>
        <h2 className="font-semibold text-lg mr-2">{meta.title || t('pages.editor.untitled')}</h2>
        {systemKey && <Badge variant="outline">{t('pages.system.badge')} · {meta.lang.toUpperCase()}</Badge>}
        {isCampaign && <Badge variant="outline">{t('pages.campaign.badge')} · {meta.lang.toUpperCase()}</Badge>}
        <Badge variant={status === 'published' ? 'default' : 'secondary'}>
          {t(status === 'published' ? 'common.published' : 'common.draft')}
        </Badge>
        {dirty && <span className="text-xs text-muted-foreground">{t('pages.editor.unsaved')}</span>}
        <div className="ml-auto flex flex-wrap gap-2">
          {historyButtons.map(({ direction, Icon, enabled, keys, aria }) => (
            // aria-disabled, not disabled: a disabled button would lose the keyboard focus at the last step.
            <Button
              key={direction} type="button" variant="ghost" size="sm" className="aria-disabled:cursor-default aria-disabled:opacity-40"
              aria-disabled={!enabled} aria-keyshortcuts={aria} title={`${t(`pages.editor.${direction}`)} (${keys})`}
              onClick={() => step(direction)}
            >
              <Icon className="w-4 h-4" aria-hidden="true" /><span className="sr-only">{t(`pages.editor.${direction}`)}</span>
            </Button>
          ))}
          {id && publicPath && (systemKey || isCampaign || SLUG_RE.test(meta.slug)) && (
            <Button asChild type="button" variant="ghost" size="sm">
              <a href={publicPath} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="w-4 h-4 mr-1" /> {t('pages.editor.view')}
              </a>
            </Button>
          )}
          {status === 'published' ? (
            <>
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => save('draft')}>
                {t('pages.editor.unpublish')}
              </Button>
              <Button type="button" size="sm" disabled={saving || blocking} onClick={() => save('published')}>
                {t('pages.editor.updatePublished')}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => save('draft')}>
                {t('pages.editor.saveDraft')}
              </Button>
              <Button type="button" size="sm" disabled={saving || blocking} onClick={() => save('published')}>
                {t('pages.editor.publish')}
              </Button>
            </>
          )}
        </div>
      </div>

      {id && status !== 'published' && <AiDraftNotice draft={aiDrafts[id]} />}
      {id && status !== 'published' && (aiDrafts[id] || aiDraftsFailed) && <AiDraftFilms films={blockFilms(doc.blocks)} />}

      {mark && current && (
        <AiProposalPanel
          key={mark.id} kind="page" proposal={proposal} isLoading={proposalLoading} isError={proposalFailed} waiting={waiting.length}
          current={current} compareWith={source && !id ? source.lang : undefined} versionExists={!!proposal && !source && proposal.base.lang !== proposal.lang}
          dirty={dirty} saving={saving} applied={isApplied} onApply={applyProposal} onDiscarded={(done) => setHandled((ids) => [...ids, done])}
        >
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showProposal} onChange={(e) => setShowProposal(e.target.checked)} />{t('aiProposals.preview')}
          </label>
        </AiProposalPanel>
      )}

      {warnings.length > 0 && (
        <Alert>
          <AlertTriangle className="w-4 h-4" />
          <AlertDescription>
            {t('pages.editor.parseWarnings', { count: warnings.length })}
            <ul className="list-disc ml-5 mt-1 text-xs">
              {warnings.map((w, i) => (
                <li key={i}>{t(`pages.warnings.${w.code}`, { type: w.type ?? '', detail: w.detail ?? '' })}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {blocking && (
        <Alert variant="destructive">
          <AlertCircle className="w-4 h-4" />
          <AlertDescription>
            {t('pages.editor.publishBlocked')}
            <ul className="list-disc ml-5 mt-1 text-xs">
              {metaErrors.map((c) => <li key={c}>{t(`pages.issues.${c}`)}</li>)}
              {issues.filter((i) => i.severity === 'error').map((i) => (
                <li key={`${i.blockId}-${i.code}`}>
                  <button type="button" className="underline" onClick={() => setSelectedId(i.blockId)}>
                    {t(`pages.blocks.${i.type}`)}
                  </button>
                  {': '}{t(`pages.issues.${i.code}`)}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        {/* Left: settings, block list, form */}
        <div className="space-y-4">
          <Collapsible open={settingsOpen} onOpenChange={setSettingsOpen} className="bg-card border border-border rounded-xl p-4">
            <CollapsibleTrigger className="flex w-full items-center justify-between font-semibold text-sm">
              {t('pages.editor.settings')}
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-3 pt-3">
              <div className="space-y-1.5">
                <Label htmlFor="page-title">{t('pages.meta.title')}</Label>
                <Input id="page-title" value={meta.title} onChange={(e) => setMetaField('title', e.target.value)} />
              </div>
              {systemKey ? (
                <p className="text-xs text-muted-foreground">
                  {t('pages.system.editorHint', { page: t(`pages.system.names.${systemKey}`), path: publicPath, lang: languageName(meta.lang) })}
                </p>
              ) : isCampaign ? (
                <p className="text-xs text-muted-foreground">
                  {t('pages.campaign.editorHint', { path: campaign ? campaignPath(campaign.slug, meta.lang) : campaignPath('…', meta.lang), lang: languageName(meta.lang) })}
                </p>
              ) : (<>
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="page-slug">{t('pages.meta.slug')}</Label>
                  <Input
                    id="page-slug" value={meta.slug}
                    onChange={(e) => setMetaField('slug', e.target.value.toLowerCase())}
                    aria-invalid={!SLUG_RE.test(meta.slug) || undefined}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="page-lang">{t('pages.meta.lang')}</Label>
                  <Select value={meta.lang} onValueChange={(v) => setMetaField('lang', v)}>
                    <SelectTrigger id="page-lang" className="w-32"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {pageLanguages(enabled, [meta.lang]).map((code) => (
                        <SelectItem key={code} value={code} lang={code}>{languageName(code)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">{t('pages.meta.slugHelp', { path: publicPath })}</p>
              </>)}
              <div className="space-y-1.5">
                <Label htmlFor="page-seo-title">{t('pages.meta.seoTitle')}</Label>
                <Input id="page-seo-title" value={meta.seo_title} maxLength={70} onChange={(e) => setMetaField('seo_title', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="page-seo-desc">{t('pages.meta.seoDescription')}</Label>
                <Textarea id="page-seo-desc" rows={2} value={meta.seo_description} maxLength={200} onChange={(e) => setMetaField('seo_description', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="page-og">{t('pages.meta.ogImage')}</Label>
                <Input id="page-og" value={meta.og_image_url} placeholder="https://…" onChange={(e) => setMetaField('og_image_url', e.target.value)} />
              </div>
            </CollapsibleContent>
          </Collapsible>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm">{t('pages.editor.blocks')}</h3>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="sm" variant="outline"><Plus className="w-4 h-4 mr-1" /> {t('pages.editor.addBlock')}</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  {BLOCK_GROUPS.map((group) => {
                    // "The page's own content" only on system pages with their own content, and only once.
                    // The campaign blocks only on campaign pages.
                    const types = group.types.filter((type) => (type !== 'pageContent' || (native && !hasPageContent))
                      && (!BLOCK_REGISTRY[type].campaignOnly || isCampaign));
                    if (!types.length) return null;
                    return (
                      <div key={group.id}>
                        {group.id !== 'content' && <DropdownMenuSeparator />}
                        <DropdownMenuLabel className="text-xs text-muted-foreground">{t(`pages.groups.${group.id}`)}</DropdownMenuLabel>
                        {types.map((type) => {
                          const ui = BLOCK_REGISTRY[type];
                          const Icon = ui.icon;
                          const off = !!ui.module && !isEnabled(ui.module);
                          return (
                            <DropdownMenuItem key={type} onSelect={() => addBlock(type)}>
                              <Icon className="w-4 h-4 mr-2" aria-hidden="true" /> {t(`pages.blocks.${type}`)}
                              {off && <span className="ml-auto text-[11px] text-muted-foreground">{t('pages.editor.moduleOff')}</span>}
                            </DropdownMenuItem>
                          );
                        })}
                      </div>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {pageIssues.map((i) => (
              <p key={i.code} className="flex items-start gap-1.5 text-xs text-amber-800">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                {t(`pages.issues.${i.code}`)}
                {i.code === 'pageContentMissing' && (
                  <button type="button" className="underline ml-1" onClick={() => addBlock('pageContent')}>{t('pages.editor.addPageContent')}</button>
                )}
              </p>
            ))}
            {doc.blocks.length === 0 ? (
              <p className="text-sm text-muted-foreground border border-dashed border-border rounded-lg p-6 text-center">{t('pages.editor.empty')}</p>
            ) : (
              <DndContext
                sensors={sensors} collisionDetection={closestCenter}
                onDragStart={() => setDragging(true)} onDragCancel={() => setDragging(false)} onDragEnd={onDragEnd}
              >
                <SortableContext items={doc.blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
                  <ul className="space-y-2" aria-label={t('pages.editor.blocks')}>
                    {doc.blocks.map((b) => (
                      <SortableBlockRow
                        key={b.id}
                        block={b}
                        selected={b.id === selectedId}
                        issues={issuesFor(b.id)}
                        moduleOff={!!BLOCK_REGISTRY[b.type].module && !isEnabled(BLOCK_REGISTRY[b.type].module!)}
                        onSelect={() => setSelectedId(b.id)}
                        onDuplicate={() => {
                          const copy = cloneBlock(b);
                          setBlocks((bs) => { const i = bs.findIndex((x) => x.id === b.id); const n = [...bs]; n.splice(i + 1, 0, copy); return n; });
                          setSelectedId(copy.id);
                        }}
                        onDelete={() => {
                          setBlocks((bs) => bs.filter((x) => x.id !== b.id));
                          if (selectedId === b.id) setSelectedId(null);
                        }}
                      />
                    ))}
                  </ul>
                </SortableContext>
              </DndContext>
            )}
          </div>

          {selected && (
            <div className="bg-card border border-border rounded-xl p-4 space-y-4">
              <h3 className="font-semibold text-sm">{t('pages.editor.editBlock', { block: t(`pages.blocks.${selected.type}`) })}</h3>
              {selectedIssues.length > 0 && (
                <ul className="space-y-1 text-xs">
                  {selectedIssues.map((i) => (
                    <li key={i.code} className={`flex items-start gap-1.5 ${i.severity === 'error' ? 'text-destructive' : 'text-amber-800'}`}>
                      {i.severity === 'error' ? <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
                      {t(`pages.issues.${i.code}`)}
                    </li>
                  ))}
                </ul>
              )}
              <LinkLanguageContext.Provider value={meta.lang}>
                <BlockForm key={`${selected.id}:${selected.type}`} block={selected} onChange={onSelectedChange} revision={formRevision} hints={selected.type === 'campaignHero' ? heroHints : undefined} />
              </LinkLanguageContext.Provider>
              {selected.type === 'legalText' && (
                <ConvertLegalToText
                  document={(selected.props as LegalTextProps).document}
                  lang={meta.lang}
                  onConvert={(html) => convertLegalToText(selected.id, html)}
                />
              )}
              {BLOCK_REGISTRY[selected.type].sectionStyle !== false && (
                <Collapsible className="border-t border-border pt-3">
                  <CollapsibleTrigger className="flex w-full items-center justify-between text-sm font-medium">
                    {t('pages.section.title')}
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-3">
                    <SectionStyleControls
                      blockId={selected.id}
                      value={selected.variant}
                      onChange={(variant) => setBlocks((bs) => bs.map((b) => (b.id === selected.id ? { ...b, variant } : b)))}
                    />
                  </CollapsibleContent>
                </Collapsible>
              )}
            </div>
          )}
        </div>

        {/* Right: preview with the same components as the public page */}
        <div className="lg:sticky lg:top-4 self-start">
          {isCampaign && campaignError && <p className="text-xs text-amber-800 mb-2">{t('pages.campaign.previewMissing')}</p>}
          {previewed !== doc.blocks && <p className="mb-2 rounded border border-primary bg-muted px-3 py-2 text-sm">{t('aiProposals.previewed')}</p>}
          <PreviewFrame lang={meta.lang} surface={tokens.colors.surface} onKeyDown={onShortcut} ignorePointer={dragging}>
            <CampaignContext.Provider value={campaign ?? null}>
              {previewed.length ? <BlockRenderer blocks={previewed} preview lang={meta.lang} /> : (
                <p className="p-10 text-center text-sm text-muted-foreground">{t('pages.editor.empty')}</p>
              )}
            </CampaignContext.Provider>
          </PreviewFrame>
        </div>
      </div>
    </div>
  );
}
