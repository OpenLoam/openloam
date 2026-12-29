import '@/i18n/adminTexts';
import { useEditor, EditorContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Node, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import Placeholder from '@tiptap/extension-placeholder';
import HorizontalRule from '@tiptap/extension-horizontal-rule';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MediaLibrary } from '@/components/MediaLibrary';
import { LinkField } from '@/components/admin/links/LinkField';
import { useTranslation } from 'react-i18next';
import type { AppLanguage } from '@/lib/languages';
import { noteInput } from '@/lib/unsavedChanges';
import { countImagesMissingAlt } from '@/lib/imageAlt';
import { renderLessonHtml, rawHtmlToElement } from '@/lib/courseExport/sanitize';
import {
  Bold, Italic, Underline as UnderlineIcon, Strikethrough,
  Heading1, Heading2, Heading3,
  List, ListOrdered, Quote, Minus, Code, Link as LinkIcon,
  AlertTriangle, Image as ImageIcon, AlignLeft, AlignCenter, AlignRight,
  Table as TableIcon, Undo, Redo, FileCode, Pencil, Trash2, WrapText,
  ArrowDownToLine, ArrowUpToLine, ArrowLeftToLine, ArrowRightToLine,
  Rows3, Columns3,
} from 'lucide-react';

// ─── Raw HTML Block Node ──────────────────────────────────────────────────────

/** On mousedown: the text keeps its selection while a button is pressed. The action is on click, so that Enter and Space work too. */
const keepSelection = (e: MouseEvent) => e.preventDefault();

function RawHtmlBlockView({ node, updateAttributes, deleteNode }: NodeViewProps) {
  const { t } = useTranslation('admin');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(node.attrs.html);
  const isEmpty = !renderLessonHtml(node.attrs.html);

  const handleSave = () => {
    updateAttributes({ html: draft });
    setEditing(false);
  };

  return (
    <NodeViewWrapper className="my-3">
      <div contentEditable={false}>
        {/* Preview */}
        <div className="relative group border border-dashed border-border rounded-lg overflow-hidden">
          {isEmpty
            ? <p className="text-muted-foreground text-sm p-4">{t('editor.emptyHtml')}</p>
            : <div className="px-1" dangerouslySetInnerHTML={{ __html: renderLessonHtml(node.attrs.html) }} />}
          <div className="absolute top-1.5 right-1.5 flex gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => { setDraft(node.attrs.html); setEditing(true); }}
              className="p-1.5 bg-background border border-border rounded text-muted-foreground hover:text-foreground shadow-sm"
              title={t('editor.editHtml')}
            aria-label={t('editor.editHtml')}
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={deleteNode}
              className="p-1.5 bg-background border border-border rounded text-muted-foreground hover:text-destructive shadow-sm"
              title={t('editor.remove')}
            aria-label={t('editor.remove')}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Edit area */}
        {editing && (
          <div className="mt-2 border border-border rounded-lg p-3 bg-muted/30 space-y-2">
            <p className="text-xs font-medium text-muted-foreground">{t('editor.editHtml')}</p>
            <textarea
              aria-label={t('editor.editHtml')}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              rows={8}
              className="w-full font-mono text-xs bg-background border border-input rounded p-2 resize-y focus:outline-none focus:ring-1 focus:ring-ring"
              autoFocus
            />
            <div className="flex gap-2">
              <Button size="sm" className="h-7 text-xs" onClick={handleSave}>{t('common.save')}</Button>
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
            </div>
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}

const RawHtmlBlock = Node.create({
  name: 'rawHtmlBlock',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      html: { default: '' },
    };
  },

  parseHTML() {
    return [{
      tag: 'div[data-type="raw-html"]',
      getAttrs: (dom) => {
        const el = dom as HTMLElement;
        const encoded = el.getAttribute('data-html');
        try {
          return { html: encoded ? decodeURIComponent(atob(encoded)) : el.innerHTML };
        } catch {
          return { html: el.innerHTML };
        }
      },
    }];
  },

  renderHTML({ node }) {
    if (typeof document !== 'undefined') {
      return rawHtmlToElement(node.attrs.html);
    }
    return ['div', { 'data-type': 'raw-html' }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(RawHtmlBlockView);
  },
});

// ─── Resizable Image Node ─────────────────────────────────────────────────────

function getImageWrapperStyle(align: string, width: string): CSSProperties {
  if (align === 'float-left') return { float: 'left', width, maxWidth: '100%', marginRight: '1rem', marginBottom: '0.5rem', marginTop: '0.25rem' };
  if (align === 'float-right') return { float: 'right', width, maxWidth: '100%', marginLeft: '1rem', marginBottom: '0.5rem', marginTop: '0.25rem' };
  return {
    display: 'block', width, maxWidth: '100%', marginTop: '0.5rem', marginBottom: '0.5rem',
    ...(align === 'left' ? { marginRight: 'auto' } : align === 'right' ? { marginLeft: 'auto' } : { marginLeft: 'auto', marginRight: 'auto' }),
  };
}

function ResizableImageView({ node, updateAttributes, selected, editor, getPos }: NodeViewProps) {
  const { t } = useTranslation('admin');
  const { src, alt, title, width = '100%', align = 'center' } = node.attrs as {
    src: string; alt?: string; title?: string; width: string; align: string;
  };

  const sizes = ['25%', '50%', '75%', '100%'];
  const btn = (active: boolean) =>
    `p-1 rounded transition-colors ${active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`;

  const isFloat = align === 'float-left' || align === 'float-right';

  const handleClick = () => {
    const pos = typeof getPos === 'function' ? getPos() : undefined;
    if (typeof pos === 'number') editor.commands.setNodeSelection(pos);
  };

  return (
    <NodeViewWrapper style={isFloat ? { display: 'block', overflow: 'hidden' } : { display: 'block', textAlign: align === 'left' ? 'left' : align === 'right' ? 'right' : 'center' }}>
      <div contentEditable={false} className="relative cursor-pointer" style={getImageWrapperStyle(align, width)} onClick={handleClick}>
        <img src={src} alt={alt ?? ''} title={title ?? ''} style={{ width: '100%', borderRadius: '8px', display: 'block' }} />
        {selected && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-background/95 backdrop-blur-sm border border-border rounded-lg shadow-lg px-1.5 py-1 z-20 whitespace-nowrap">
            {/* Float left */}
            <button type="button" onMouseDown={keepSelection} onClick={() => updateAttributes({ align: 'float-left' })} title={t('editor.floatLeft')} aria-label={t('editor.floatLeft')} aria-pressed={align === 'float-left'} className={btn(align === 'float-left')}>
              <WrapText className="w-3.5 h-3.5" />
            </button>
            {/* Block alignments */}
            <button type="button" onMouseDown={keepSelection} onClick={() => updateAttributes({ align: 'left' })} title={t('editor.blockLeft')} aria-label={t('editor.blockLeft')} aria-pressed={align === 'left'} className={btn(align === 'left')}><AlignLeft className="w-3.5 h-3.5" /></button>
            <button type="button" onMouseDown={keepSelection} onClick={() => updateAttributes({ align: 'center' })} title={t('editor.center')} aria-label={t('editor.center')} aria-pressed={align === 'center'} className={btn(align === 'center')}><AlignCenter className="w-3.5 h-3.5" /></button>
            <button type="button" onMouseDown={keepSelection} onClick={() => updateAttributes({ align: 'right' })} title={t('editor.blockRight')} aria-label={t('editor.blockRight')} aria-pressed={align === 'right'} className={btn(align === 'right')}><AlignRight className="w-3.5 h-3.5" /></button>
            {/* Float right */}
            <button type="button" onMouseDown={keepSelection} onClick={() => updateAttributes({ align: 'float-right' })} title={t('editor.floatRight')} aria-label={t('editor.floatRight')} aria-pressed={align === 'float-right'} className={btn(align === 'float-right')}>
              <WrapText className="w-3.5 h-3.5" style={{ transform: 'scaleX(-1)' }} />
            </button>
            <div className="w-px h-4 bg-border mx-0.5" />
            <input
              type="text"
              value={alt ?? ''}
              onChange={e => updateAttributes({ alt: e.target.value })}
              onKeyDown={e => e.stopPropagation()}
              placeholder={t('editor.altPlaceholder')}
              aria-label={t('editor.altLabel')}
              className={`h-6 w-40 rounded border bg-background px-1.5 text-xs ${(alt ?? '').trim() ? 'border-input' : 'border-destructive'}`}
            />
            <div className="w-px h-4 bg-border mx-0.5" />
            {sizes.map(s => (
              <button
                key={s}
                type="button"
                aria-pressed={width === s}
                onMouseDown={keepSelection}
                onClick={() => updateAttributes({ width: s })}
                className={`text-xs px-1.5 py-0.5 rounded transition-colors ${width === s ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}

const ResizableImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: '100%',
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-width') ?? '100%',
        renderHTML: ({ width }) => ({ 'data-width': width }),
      },
      align: {
        default: 'center',
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-align') ?? 'center',
        renderHTML: ({ align }) => ({ 'data-align': align }),
      },
    };
  },
  renderHTML({ HTMLAttributes }) {
    const width = HTMLAttributes['data-width'] ?? '100%';
    const align = HTMLAttributes['data-align'] ?? 'center';
    let style = `width:${width};max-width:100%;border-radius:8px;display:block;`;
    if (align === 'float-left') style += 'float:left;margin:0.25rem 1rem 0.5rem 0;';
    else if (align === 'float-right') style += 'float:right;margin:0.25rem 0 0.5rem 1rem;';
    else if (align === 'left') style += 'margin:0.5rem auto 0.5rem 0;';
    else if (align === 'right') style += 'margin:0.5rem 0 0.5rem auto;';
    else style += 'margin:0.5rem auto;';
    return ['img', { ...HTMLAttributes, style }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ResizableImageView);
  },
});

// ─── Custom Table extensions (width, cell bgcolor, cell min-height) ───────────

const CustomTable = Table.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      tableWidth: {
        default: '100%',
        parseHTML: el => (el as HTMLElement).getAttribute('data-table-width') ?? '100%',
        renderHTML: ({ tableWidth }) => ({ 'data-table-width': tableWidth, style: `width:${tableWidth}` }),
      },
    };
  },
});

function buildCellStyle(attrs: Record<string, string | null>): string {
  const parts: string[] = [];
  if (attrs.backgroundColor) parts.push(`background-color:${attrs.backgroundColor}`);
  if (attrs.minHeight) parts.push(`min-height:${attrs.minHeight}`);
  if (attrs.borderWidth) parts.push(`border-width:${attrs.borderWidth}`);
  return parts.join(';');
}

const CustomTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: el => (el as HTMLElement).getAttribute('data-bgcolor') ?? null,
        renderHTML: ({ backgroundColor }) =>
          backgroundColor ? { 'data-bgcolor': backgroundColor } : {},
      },
      minHeight: {
        default: null,
        parseHTML: el => (el as HTMLElement).getAttribute('data-minheight') ?? null,
        renderHTML: ({ minHeight }) =>
          minHeight ? { 'data-minheight': minHeight } : {},
      },
      borderWidth: {
        default: null,
        parseHTML: el => (el as HTMLElement).getAttribute('data-borderwidth') ?? null,
        renderHTML: ({ borderWidth }) =>
          borderWidth ? { 'data-borderwidth': borderWidth } : {},
      },
    };
  },
  renderHTML({ HTMLAttributes }) {
    const style = buildCellStyle(HTMLAttributes as Record<string, string | null>);
    return ['td', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, style ? { style } : {}), 0];
  },
});

const CustomTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: el => (el as HTMLElement).getAttribute('data-bgcolor') ?? null,
        renderHTML: ({ backgroundColor }) =>
          backgroundColor ? { 'data-bgcolor': backgroundColor } : {},
      },
      minHeight: {
        default: null,
        parseHTML: el => (el as HTMLElement).getAttribute('data-minheight') ?? null,
        renderHTML: ({ minHeight }) =>
          minHeight ? { 'data-minheight': minHeight } : {},
      },
      borderWidth: {
        default: null,
        parseHTML: el => (el as HTMLElement).getAttribute('data-borderwidth') ?? null,
        renderHTML: ({ borderWidth }) =>
          borderWidth ? { 'data-borderwidth': borderWidth } : {},
      },
    };
  },
  renderHTML({ HTMLAttributes }) {
    const style = buildCellStyle(HTMLAttributes as Record<string, string | null>);
    return ['th', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, style ? { style } : {}), 0];
  },
});

// ─── Toolbar helpers ──────────────────────────────────────────────────────────

interface RichTextEditorProps {
  /** The id of the visible label. */
  labelledBy: string;
  content: string;
  onChange: (html: string) => void;
  placeholder?: string;
  /** The language of the text: which addresses the page picker gives. Left out ⇒ `LinkLanguageContext`. */
  linkLanguage?: AppLanguage;
  /** The text is read outside the site (emails): chosen pages get the full address. */
  absoluteLinks?: boolean;
}

function ToolbarButton({
  onClick, active, title, children, danger,
}: {
  onClick: () => void;
  active?: boolean;
  title: string;
  children: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onMouseDown={keepSelection}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={`p-1.5 rounded text-sm transition-colors ${
        danger
          ? 'text-destructive hover:bg-destructive/10'
          : active
            ? 'bg-accent text-accent-foreground'
            : 'text-muted-foreground hover:text-foreground hover:bg-muted'
      }`}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <div className="w-px h-5 bg-border mx-0.5" />;
}

// ─── Editor ───────────────────────────────────────────────────────────────────

/** The html without the empty last paragraphs that tiptap adds when the cursor is placed in the text. */
const withoutTrailingEmpty = (html: string) => html.replace(/(<p><\/p>)+$/, '');

export function RichTextEditor({ labelledBy, content, onChange, placeholder, linkLanguage, absoluteLinks }: RichTextEditorProps) {
  const { t } = useTranslation('admin');
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const linkFieldId = useId();
  const [imageDialogOpen, setImageDialogOpen] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [imageAlt, setImageAlt] = useState('');
  const [currentHtml, setCurrentHtml] = useState(content);
  const [mediaLibraryOpen, setMediaLibraryOpen] = useState(false);
  const [htmlDialogOpen, setHtmlDialogOpen] = useState(false);
  const [htmlContent, setHtmlContent] = useState('');

  // Table insert dialog
  const tableFieldId = useId();
  const [tableDialogOpen, setTableDialogOpen] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [tableWithHeader, setTableWithHeader] = useState(true);

  // Tiptap writes the same text differently. When everything typed has been undone, the form gets back exactly
  // what it gave, so that it can tell that nothing has changed.
  const given = useRef<{ content: string; html: string } | null>(null);
  const last = useRef<string | null>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        horizontalRule: false,
      }),
      Underline,
      HorizontalRule,
      Link.configure({ openOnClick: false, HTMLAttributes: { class: 'text-accent underline cursor-pointer' } }),
      ResizableImage,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      CustomTable.configure({ resizable: false }),
      TableRow,
      CustomTableCell,
      CustomTableHeader,
      RawHtmlBlock,
    ],
    content,
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': labelledBy },
    },
    onUpdate: ({ editor, transaction }) => {
      const html = editor.getHTML();
      setCurrentHtml(html);
      // Tiptap adds an empty last paragraph when the cursor is placed in the text. That is not an edit.
      if (!transaction.docChanged) return;
      last.current = given.current?.html === withoutTrailingEmpty(html) ? given.current.content : html;
      onChange(last.current);
      noteInput();
    },
  });

  // Sync content when it changes externally
  useEffect(() => {
    // Loaded on demand, the first editor can be destroyed by Tiptap before it is mounted (its 1 ms timer).
    // useEditor then makes a new one, and this runs again with that.
    if (editor?.isDestroyed) return;
    if (editor && content !== last.current) {
      if (content !== editor.getHTML()) editor.commands.setContent(content, { emitUpdate: false });
      last.current = content;
      given.current = { content, html: withoutTrailingEmpty(editor.getHTML()) };
    }
    // Count what the editor actually shows (tiptap may drop nodes on load)
    setCurrentHtml(editor ? editor.getHTML() : content);
  }, [content, editor]);

  if (!editor) return null;

  const missingAlt = countImagesMissingAlt(currentHtml);

  const addLink = () => {
    if (linkUrl) {
      editor.chain().focus().setLink({ href: linkUrl }).run();
    } else {
      editor.chain().focus().unsetLink().run();
    }
    setLinkUrl('');
    setLinkDialogOpen(false);
  };

  const addImage = () => {
    if (imageUrl) {
      editor.chain().focus().setImage({ src: imageUrl, alt: imageAlt.trim() }).run();
    }
    setImageUrl('');
    setImageAlt('');
    setImageDialogOpen(false);
  };

  const insertHtmlBlock = () => {
    if (htmlContent.trim()) {
      editor.chain().focus().insertContent({
        type: 'rawHtmlBlock',
        attrs: { html: htmlContent },
      }).run();
    }
    setHtmlContent('');
    setHtmlDialogOpen(false);
  };

  const insertTable = () => {
    editor.chain().focus().insertTable({
      rows: tableRows,
      cols: tableCols,
      withHeaderRow: tableWithHeader,
    }).run();
    setTableDialogOpen(false);
  };

  // Get current cell bgcolor from selection
  const currentCellBgColor = (() => {
    const attrs = editor.getAttributes('tableCell');
    const hAttrs = editor.getAttributes('tableHeader');
    return attrs.backgroundColor ?? hAttrs.backgroundColor ?? '#ffffff';
  })();

  // Get current cell minHeight
  const currentMinHeight = (() => {
    const attrs = editor.getAttributes('tableCell');
    const hAttrs = editor.getAttributes('tableHeader');
    return attrs.minHeight ?? hAttrs.minHeight ?? '';
  })();

  // Get current table width
  const currentTableWidth = editor.getAttributes('table').tableWidth ?? '100%';

  const setCellBgColor = (color: string) => {
    editor.chain().focus().setCellAttribute('backgroundColor', color === '#ffffff' ? null : color).run();
  };

  const setCellMinHeight = (height: string) => {
    editor.chain().focus().setCellAttribute('minHeight', height || null).run();
  };

  const setCellBorderWidth = (width: string) => {
    editor.chain().focus().setCellAttribute('borderWidth', width || null).run();
  };

  const currentBorderWidth = (() => {
    const attrs = editor.getAttributes('tableCell');
    const hAttrs = editor.getAttributes('tableHeader');
    return attrs.borderWidth ?? hAttrs.borderWidth ?? '';
  })();

  const setTableWidth = (width: string) => {
    editor.chain().focus().updateAttributes('table', { tableWidth: width }).run();
  };

  const isInTable = editor.isActive('table');

  return (
    <div className="border border-border rounded-lg overflow-hidden">
      {/* Main Toolbar */}
      <div role="group" aria-label={t('editor.toolbar')} className="flex flex-wrap items-center gap-0.5 p-2 border-b border-border bg-muted/30">
        {/* Undo/Redo */}
        <ToolbarButton onClick={() => editor.chain().focus().undo().run()} title={t('editor.undo')}>
          <Undo className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton onClick={() => editor.chain().focus().redo().run()} title={t('editor.redo')}>
          <Redo className="w-4 h-4" />
        </ToolbarButton>

        <Divider />

        {/* Headings */}
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          active={editor.isActive('heading', { level: 1 })}
          title={t('editor.h1')}
        >
          <Heading1 className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          active={editor.isActive('heading', { level: 2 })}
          title={t('editor.h2')}
        >
          <Heading2 className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          active={editor.isActive('heading', { level: 3 })}
          title={t('editor.h3')}
        >
          <Heading3 className="w-4 h-4" />
        </ToolbarButton>

        <Divider />

        {/* Text formatting */}
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleBold().run()}
          active={editor.isActive('bold')}
          title={t('editor.bold')}
        >
          <Bold className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleItalic().run()}
          active={editor.isActive('italic')}
          title={t('editor.italic')}
        >
          <Italic className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleUnderline().run()}
          active={editor.isActive('underline')}
          title={t('editor.underline')}
        >
          <UnderlineIcon className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleStrike().run()}
          active={editor.isActive('strike')}
          title={t('editor.strike')}
        >
          <Strikethrough className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleCode().run()}
          active={editor.isActive('code')}
          title={t('editor.code')}
        >
          <Code className="w-4 h-4" />
        </ToolbarButton>

        <Divider />

        {/* Alignment */}
        <ToolbarButton
          onClick={() => editor.chain().focus().setTextAlign('left').run()}
          active={editor.isActive({ textAlign: 'left' })}
          title={t('editor.alignLeft')}
        >
          <AlignLeft className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().setTextAlign('center').run()}
          active={editor.isActive({ textAlign: 'center' })}
          title={t('editor.alignCenter')}
        >
          <AlignCenter className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().setTextAlign('right').run()}
          active={editor.isActive({ textAlign: 'right' })}
          title={t('editor.alignRight')}
        >
          <AlignRight className="w-4 h-4" />
        </ToolbarButton>

        <Divider />

        {/* Lists */}
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          active={editor.isActive('bulletList')}
          title={t('editor.bulletList')}
        >
          <List className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          active={editor.isActive('orderedList')}
          title={t('editor.orderedList')}
        >
          <ListOrdered className="w-4 h-4" />
        </ToolbarButton>

        <Divider />

        {/* Blocks */}
        <ToolbarButton
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
          active={editor.isActive('blockquote')}
          title={t('editor.quote')}
        >
          <Quote className="w-4 h-4" />
        </ToolbarButton>
        <ToolbarButton
          onClick={() => editor.chain().focus().setHorizontalRule().run()}
          title={t('editor.hr')}
        >
          <Minus className="w-4 h-4" />
        </ToolbarButton>

        <Divider />

        {/* Link */}
        <ToolbarButton
          onClick={() => {
            setLinkUrl(editor.getAttributes('link').href ?? '');
            setLinkDialogOpen(true);
          }}
          active={editor.isActive('link')}
          title={t('editor.link')}
        >
          <LinkIcon className="w-4 h-4" />
        </ToolbarButton>

        {/* Image */}
        <ToolbarButton
          onClick={() => { setImageUrl(''); setImageAlt(''); setImageDialogOpen(true); }}
          title={t('editor.image')}
        >
          <ImageIcon className="w-4 h-4" />
        </ToolbarButton>

        {/* Table */}
        <ToolbarButton
          onClick={() => setTableDialogOpen(true)}
          active={isInTable}
          title={t('editor.insertTable')}
        >
          <TableIcon className="w-4 h-4" />
        </ToolbarButton>

        {/* HTML block */}
        <ToolbarButton
          onClick={() => { setHtmlContent(''); setHtmlDialogOpen(true); }}
          active={htmlDialogOpen}
          title={t('editor.insertHtml')}
        >
          <FileCode className="w-4 h-4" />
        </ToolbarButton>
      </div>

      {/* ── Table context toolbar ─────────────────────────────────────────── */}
      {isInTable && (
        <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 border-b border-border bg-amber-50/60 dark:bg-amber-950/20">
          {/* Rows */}
          <span className="text-xs text-muted-foreground font-medium flex items-center gap-1 mr-1">
            <Rows3 className="w-3.5 h-3.5" />{t('editor.rowShort')}
          </span>
          <ToolbarButton onClick={() => editor.chain().focus().addRowBefore().run()} title={t('editor.rowBefore')}>
            <ArrowUpToLine className="w-3.5 h-3.5" />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().addRowAfter().run()} title={t('editor.rowAfter')}>
            <ArrowDownToLine className="w-3.5 h-3.5" />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().deleteRow().run()} title={t('editor.deleteRow')} danger>
            <Minus className="w-3.5 h-3.5" />
          </ToolbarButton>

          <Divider />

          {/* Columns */}
          <span className="text-xs text-muted-foreground font-medium flex items-center gap-1 mr-1">
            <Columns3 className="w-3.5 h-3.5" />{t('editor.colShort')}
          </span>
          <ToolbarButton onClick={() => editor.chain().focus().addColumnBefore().run()} title={t('editor.colBefore')}>
            <ArrowLeftToLine className="w-3.5 h-3.5" />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().addColumnAfter().run()} title={t('editor.colAfter')}>
            <ArrowRightToLine className="w-3.5 h-3.5" />
          </ToolbarButton>
          <ToolbarButton onClick={() => editor.chain().focus().deleteColumn().run()} title={t('editor.deleteCol')} danger>
            <Minus className="w-3.5 h-3.5" />
          </ToolbarButton>

          <Divider />

          {/* Cell background color */}
          <span className="text-xs text-muted-foreground font-medium">{t('editor.cellColor')}</span>
          <div className="flex items-center gap-1">
            <input
              type="color"
              value={currentCellBgColor}
              onChange={e => setCellBgColor(e.target.value)}
              className="w-7 h-7 rounded border border-input cursor-pointer p-0.5 bg-card"
              title={t('editor.cellBg')}
              aria-label={t('editor.cellBg')}
            />
            {currentCellBgColor !== '#ffffff' && (
              <button
                type="button"
                onMouseDown={keepSelection}
                onClick={() => setCellBgColor('#ffffff')}
                className="text-xs text-muted-foreground hover:text-foreground px-1"
                title={t('editor.clearCellBg')}
                aria-label={t('editor.clearCellBg')}
              >
                ✕
              </button>
            )}
          </div>

          <Divider />

          {/* Cell border width */}
          <span className="text-xs text-muted-foreground font-medium">{t('editor.border')}</span>
          <div className="flex gap-0.5">
            {[{ label: t('editor.none'), val: '0px' }, { label: '1px', val: '1px' }, { label: '2px', val: '2px' }, { label: '3px', val: '3px' }].map(({ label, val }) => (
              <button
                key={val}
                type="button"
                onMouseDown={keepSelection}
                onClick={() => setCellBorderWidth(val === '0px' ? '' : val)}
                aria-label={`${t('editor.border')} ${label}`}
                aria-pressed={(currentBorderWidth || '1px') === val}
                className={`text-xs px-1.5 py-0.5 rounded transition-colors ${
                  (currentBorderWidth || '1px') === val || (val === '1px' && !currentBorderWidth)
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <Divider />

          {/* Cell min-height */}
          <span className="text-xs text-muted-foreground font-medium">{t('editor.height')}</span>
          <div className="flex gap-0.5">
            {['', '40px', '80px', '120px'].map(h => (
              <button
                key={h || 'auto'}
                type="button"
                onMouseDown={keepSelection}
                onClick={() => setCellMinHeight(h)}
                aria-label={`${t('editor.height')} ${h || t('editor.auto')}`}
                aria-pressed={currentMinHeight === (h || null)}
                className={`text-xs px-1.5 py-0.5 rounded transition-colors ${
                  currentMinHeight === (h || null)
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                {h || t('editor.auto')}
              </button>
            ))}
          </div>

          <Divider />

          {/* Table width */}
          <span className="text-xs text-muted-foreground font-medium">{t('editor.width')}</span>
          <div className="flex gap-0.5">
            {['25%', '50%', '75%', '100%'].map(w => (
              <button
                key={w}
                type="button"
                onMouseDown={keepSelection}
                onClick={() => setTableWidth(w)}
                aria-label={`${t('editor.width')} ${w}`}
                aria-pressed={currentTableWidth === w}
                className={`text-xs px-1.5 py-0.5 rounded transition-colors ${
                  currentTableWidth === w
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                {w}
              </button>
            ))}
          </div>

          <Divider />

          {/* Delete table */}
          <ToolbarButton onClick={() => editor.chain().focus().deleteTable().run()} title={t('editor.deleteTable')} danger>
            <Trash2 className="w-3.5 h-3.5" />
          </ToolbarButton>
        </div>
      )}

      {/* Link dialog */}
      {linkDialogOpen && (
        <div className="flex items-start gap-2 px-3 py-2 border-b border-border bg-muted/20">
          <LinkIcon className="w-4 h-4 text-muted-foreground flex-shrink-0" />
          <label htmlFor={linkFieldId} className="sr-only">{t('editor.link')}</label>
          <LinkField
            id={linkFieldId}
            label={t('editor.link')}
            lang={linkLanguage}
            absolute={absoluteLinks}
            small
            autoFocus
            value={linkUrl}
            onChange={setLinkUrl}
            placeholder="https://..."
            onKeyDown={e => { if (e.key === 'Enter') addLink(); if (e.key === 'Escape') { setLinkDialogOpen(false); editor.commands.focus(); } }}
          />
          <Button size="sm" className="h-7 text-xs" onClick={addLink}>{t('editor.ok')}</Button>
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setLinkDialogOpen(false); editor.commands.focus(); }}>{t('common.cancel')}</Button>
        </div>
      )}

      {/* Image dialog */}
      {imageDialogOpen && (
        <div className="flex items-center gap-2 px-3 py-2 border-b border-border bg-muted/20">
          <ImageIcon className="w-4 h-4 text-muted-foreground flex-shrink-0" />
          <Input
            autoFocus
            value={imageUrl}
            onChange={e => setImageUrl(e.target.value)}
            placeholder={t('editor.imageUrlPlaceholder')}
            aria-label={t('editor.image')}
            className="h-7 text-sm"
            onKeyDown={e => { if (e.key === 'Enter') addImage(); if (e.key === 'Escape') { setImageDialogOpen(false); editor.commands.focus(); } }}
          />
          <Input
            value={imageAlt}
            onChange={e => setImageAlt(e.target.value)}
            placeholder={t('editor.altPlaceholder')}
            aria-label={t('editor.altLabel')}
            className="h-7 text-sm"
            onKeyDown={e => { if (e.key === 'Enter') addImage(); if (e.key === 'Escape') { setImageDialogOpen(false); editor.commands.focus(); } }}
          />
          <Button size="sm" className="h-7 text-xs" onClick={addImage}>{t('editor.ok')}</Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setMediaLibraryOpen(true)}>{t('editor.library')}</Button>
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setImageDialogOpen(false); editor.commands.focus(); }}>{t('common.cancel')}</Button>
        </div>
      )}

      {/* Table insert dialog */}
      {tableDialogOpen && (
        <div className="px-3 py-3 border-b border-border bg-muted/20 space-y-3">
          <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
            <TableIcon className="w-3.5 h-3.5" />
            {t('editor.insertTable')}
          </p>
          <div className="flex items-center gap-4">
            <div className="space-y-1">
              <Label htmlFor={`${tableFieldId}-rows`} className="text-xs">{t('editor.rows')}</Label>
              <Input
                type="number"
                min={1}
                max={20}
                id={`${tableFieldId}-rows`}
                value={tableRows}
                onChange={e => setTableRows(Math.max(1, Math.min(20, parseInt(e.target.value) || 1)))}
                className="h-7 w-20 text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${tableFieldId}-columns`} className="text-xs">{t('editor.columns')}</Label>
              <Input
                type="number"
                min={1}
                max={10}
                id={`${tableFieldId}-columns`}
                value={tableCols}
                onChange={e => setTableCols(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                className="h-7 w-20 text-sm"
              />
            </div>
            <div className="flex items-center gap-2 pt-4">
              <input
                type="checkbox"
                id="with-header"
                checked={tableWithHeader}
                onChange={e => setTableWithHeader(e.target.checked)}
                className="rounded"
              />
              <Label htmlFor="with-header" className="text-xs cursor-pointer">{t('editor.headerRow')}</Label>
            </div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" className="h-7 text-xs" onClick={insertTable}>{t('editor.insert')}</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setTableDialogOpen(false); editor.commands.focus(); }}>{t('common.cancel')}</Button>
          </div>
        </div>
      )}

      {/* HTML block dialog */}
      {htmlDialogOpen && (
        <div className="px-3 py-3 border-b border-border bg-muted/20 space-y-2">
          <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
            <FileCode className="w-3.5 h-3.5" />
            {t('editor.pasteHtml')}
          </p>
          <textarea
            aria-label={t('editor.pasteHtml')}
            autoFocus
            value={htmlContent}
            onChange={e => setHtmlContent(e.target.value)}
            placeholder={'<div style="...">\n  ...\n</div>'}
            rows={6}
            className="w-full font-mono text-xs bg-background border border-input rounded p-2 resize-y focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <div className="flex gap-2">
            <Button size="sm" className="h-7 text-xs" onClick={insertHtmlBlock}>{t('editor.insert')}</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setHtmlDialogOpen(false)}>{t('common.cancel')}</Button>
          </div>
        </div>
      )}

      {/* Media library modal */}
      <MediaLibrary
        open={mediaLibraryOpen}
        onClose={() => setMediaLibraryOpen(false)}
        onSelect={(url) => {
          // Fill in the URL and let admin write alt text before the image is inserted (OK).
          setImageUrl(url);
          setMediaLibraryOpen(false);
        }}
      />

      {missingAlt > 0 && (
        <div role="alert" className="flex items-center gap-2 px-3 py-2 border-b border-border bg-destructive/10 text-xs text-destructive">
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
          {t('editor.altMissingWarning', { count: missingAlt })}
        </div>
      )}

      {/* Editor area */}
      <EditorContent
        editor={editor}
        className="min-h-[250px] p-4 prose prose-slate max-w-none focus-within:outline-none text-foreground
          [&_.ProseMirror]:outline-none [&_.ProseMirror]:min-h-[220px] [&_.ProseMirror]:overflow-auto
          [&_.ProseMirror_p.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]
          [&_.ProseMirror_p.is-editor-empty:first-child::before]:text-muted-foreground
          [&_.ProseMirror_p.is-editor-empty:first-child::before]:float-left
          [&_.ProseMirror_p.is-editor-empty:first-child::before]:pointer-events-none
          [&_.ProseMirror_h1]:text-2xl [&_.ProseMirror_h1]:font-bold [&_.ProseMirror_h1]:mb-3 [&_.ProseMirror_h1]:mt-4
          [&_.ProseMirror_h2]:text-xl [&_.ProseMirror_h2]:font-bold [&_.ProseMirror_h2]:mb-2 [&_.ProseMirror_h2]:mt-4
          [&_.ProseMirror_h3]:text-lg [&_.ProseMirror_h3]:font-semibold [&_.ProseMirror_h3]:mb-2 [&_.ProseMirror_h3]:mt-3
          [&_.ProseMirror_blockquote]:border-l-4 [&_.ProseMirror_blockquote]:border-accent [&_.ProseMirror_blockquote]:pl-4 [&_.ProseMirror_blockquote]:italic [&_.ProseMirror_blockquote]:text-muted-foreground
          [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:pl-6 [&_.ProseMirror_ul]:my-2
          [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-6 [&_.ProseMirror_ol]:my-2
          [&_.ProseMirror_code]:bg-muted [&_.ProseMirror_code]:px-1.5 [&_.ProseMirror_code]:py-0.5 [&_.ProseMirror_code]:rounded [&_.ProseMirror_code]:text-sm [&_.ProseMirror_code]:font-mono
          [&_.ProseMirror_pre]:bg-muted [&_.ProseMirror_pre]:p-4 [&_.ProseMirror_pre]:rounded-lg [&_.ProseMirror_pre]:my-3 [&_.ProseMirror_pre]:overflow-x-auto
          [&_.ProseMirror_hr]:border-border [&_.ProseMirror_hr]:my-4
          [&_.ProseMirror_table]:border-collapse [&_.ProseMirror_table]:my-4
          [&_.ProseMirror_th]:border [&_.ProseMirror_th]:border-border [&_.ProseMirror_th]:px-3 [&_.ProseMirror_th]:py-2 [&_.ProseMirror_th]:bg-muted [&_.ProseMirror_th]:font-semibold [&_.ProseMirror_th]:text-left
          [&_.ProseMirror_td]:border [&_.ProseMirror_td]:border-border [&_.ProseMirror_td]:px-3 [&_.ProseMirror_td]:py-2"
      />
    </div>
  );
}
