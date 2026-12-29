import '@/i18n/adminTexts';
import { useState, useRef, useMemo, useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Upload, Trash2, Copy, Check, Loader2, ImageOff, Folder, FolderPlus, ChevronRight } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import {
  INSTRUCTORS_DIR, baseFolder, breadcrumbs, canOpenFolder, createFolderError, instructorIdOf,
  joinPath, sanitizeFolderName, splitPath,
} from '@/lib/mediaFolders';
import { countFiles, createPlaceholder, listFolder, removeFolder } from '@/lib/mediaStorage';
import { MAX_UPLOAD_FILES, UPLOAD_TOAST_ID, dragHasFiles, mediaUploads, readDrop } from '@/lib/mediaUploads';
import type { UploadState } from '@/lib/uploadQueue';
import { MediaUploadStatus } from '@/components/MediaUploadStatus';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';

/** Names shown in a message; a long list is cut off. */
const nameList = (names: string[]) => names.slice(0, 5).join(', ') + (names.length > 5 ? ' …' : '');

/** Open libraries (not one that is on its way out). With none, the result of an upload is shown as a message instead. */
let visibleLibraries = 0;

interface MediaLibraryProps {
  open: boolean;
  onClose: () => void;
  onSelect?: (url: string) => void; // if undefined = management mode
  inline?: boolean; // render without Dialog wrapper (for the Admin Media tab)
}

function MediaLibraryContent({
  onSelect,
  enabled,
}: {
  onSelect?: (url: string) => void;
  enabled: boolean;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadButtonRef = useRef<HTMLButtonElement>(null);
  const { user, isAdmin } = useAuth();
  const viewer = useMemo(() => ({ isAdmin, userId: user?.id ?? null }), [isAdmin, user?.id]);
  const base = baseFolder(viewer);
  const [path, setPath] = useState(base);
  const uploads = useSyncExternalStore(mediaUploads.subscribe, mediaUploads.getState);
  const uploading = uploads.running;
  const [dragOver, setDragOver] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [folderToDelete, setFolderToDelete] = useState<{ path: string; name: string } | null>(null);
  const [folderFileCount, setFolderFileCount] = useState<number | null>(null);
  const [deletingFolder, setDeletingFolder] = useState(false);

  // The folder to show follows the user (e.g. the session arrives after the first render)
  useEffect(() => {
    setPath((current) => (canOpenFolder(current, viewer) ? current : base));
  }, [viewer, base]);

  const { data: entries = [], isLoading } = useQuery({
    queryKey: ['media-files', path],
    enabled: enabled && (isAdmin || !!user),
    queryFn: async () => {
      const list = await listFolder(path);
      // An instructor's own folder is created the first time it is opened
      if (!isAdmin && list.length === 0 && path === base && base !== '') {
        try { await createPlaceholder(base); } catch { /* exists already, or no role: the folder stays empty */ }
      }
      return list;
    },
  });
  const folders = entries.filter((e) => e.isFolder);
  const files = entries.filter((e) => !e.isFolder);

  // Admin sees instructor folders by name (the path holds the id)
  const instructorIds = folders.map((f) => f.name).filter((n) => path === INSTRUCTORS_DIR && instructorIdOf(`${INSTRUCTORS_DIR}/${n}`));
  const { data: instructorNames = {} } = useQuery({
    queryKey: ['media-instructor-names', instructorIds.join(',')],
    enabled: enabled && isAdmin && instructorIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('id, name, email').in('id', instructorIds);
      if (error) throw error;
      return Object.fromEntries((data ?? []).map((p) => [p.id, p.name || p.email || p.id]));
    },
  });

  const folderLabel = (name: string, parent: string): string => {
    if (parent === '' && name === INSTRUCTORS_DIR) return t('mediaFolders.instructorsRoot');
    if (parent === INSTRUCTORS_DIR) return instructorNames[name] ?? name;
    return name;
  };
  const crumbLabel = (crumbPath: string, name: string): string => {
    if (crumbPath === '') return t('mediaFolders.root');
    if (!isAdmin && crumbPath === base) return t('mediaFolders.mine');
    return folderLabel(name, splitPath(crumbPath).slice(0, -1).join('/'));
  };

  const getPublicUrl = (name: string) =>
    supabase.storage.from('media').getPublicUrl(joinPath(path, name)).data.publicUrl;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['media-files'] });

  const canUpload = !!user && path !== INSTRUCTORS_DIR && (isAdmin || canOpenFolder(path, viewer));

  // Once per batch, not per file (Supabase traffic). Also runs when the library has been closed meanwhile.
  const uploadsFinished = ({ uploaded, total, failed }: UploadState) => {
    if (uploaded > 0) void refresh();
    if (visibleLibraries > 0) return;
    if (failed.length === 0) {
      toast.success(t('media.resultOk', { count: uploaded }), {
        id: UPLOAD_TOAST_ID, description: undefined, duration: undefined, closeButton: undefined,
      });
    }
    else {
      toast.error(t('media.resultFailed', { uploaded, total, failed: failed.length }), {
        id: UPLOAD_TOAST_ID,
        description: `${nameList(failed.map((f) => f.file.name))}. ${t('media.openToRetry')}`,
        duration: Infinity,
        closeButton: true,
      });
    }
  };

  const startUpload = (chosen: File[]) => {
    if (chosen.length === 0 || !user) return;
    if (mediaUploads.getState().running) {
      toast.error(t('media.busy'));
    } else if (chosen.length > MAX_UPLOAD_FILES) {
      toast.error(t('media.tooMany', { count: chosen.length, max: MAX_UPLOAD_FILES }));
    } else {
      // The queue remembers the folder, so opening another one meanwhile does not move the files
      mediaUploads.start(chosen, path, user.id, uploadsFinished);
    }
  };

  const handleChoose = (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.target.files ?? []);
    e.target.value = ''; // so that the same file can be chosen again
    startUpload(chosen);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (!dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    setDragOver(false);
    if (!canUpload) {
      toast.error(t('media.notHere'));
      return;
    }
    const { images, skipped } = readDrop(e.dataTransfer);
    if (skipped.length > 0) toast.warning(t('media.skipped', { names: nameList(skipped) }));
    startUpload(images);
  };

  const retryUploads = () => {
    if (user) mediaUploads.retryFailed(user.id, uploadsFinished);
    uploadButtonRef.current?.focus(); // "Try again" disappears
  };

  const dismissResult = () => {
    mediaUploads.clear();
    uploadButtonRef.current?.focus(); // "Dismiss" disappears
  };

  // Closing the library does not stop the uploads: say so, and forget a result that has been seen
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  // `enabled` turns false when the closing animation starts, while the component is still mounted. A result
  // that comes after that is shown as a message and kept for the next time the library is opened.
  useLayoutEffect(() => {
    if (!enabled) return;
    visibleLibraries++;
    return () => {
      visibleLibraries--;
      const { running } = mediaUploads.getState();
      if (running) toast.warning(tRef.current('media.continues'), { id: UPLOAD_TOAST_ID });
      else mediaUploads.clear();
    };
  }, [enabled]);

  // A file dropped beside the library must not make the browser leave the page to show it
  useEffect(() => {
    const block = (e: DragEvent) => {
      if (e.defaultPrevented || !dragHasFiles(e.dataTransfer)) return;
      if (e.target instanceof HTMLInputElement && e.target.type === 'file') return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);

  const handleDelete = async (name: string) => {
    setDeletingId(name);
    const { error } = await supabase.storage.from('media').remove([joinPath(path, name)]);
    if (error) toast.error(t('media.deleteFailed', { name, msg: error.message }));
    refresh();
    setDeletingId(null);
  };

  const handleCreateFolder = async () => {
    const name = sanitizeFolderName(newFolderName);
    const problem = createFolderError(path, name, viewer);
    if (problem || !name) {
      toast.error(t(`mediaFolders.error.${problem ?? 'invalid_name'}`, { max: 3 }));
      return;
    }
    if (folders.some((f) => f.name === name)) {
      toast.error(t('mediaFolders.error.exists', { name }));
      return;
    }
    try {
      await createPlaceholder(joinPath(path, name));
      setNewFolderOpen(false);
      setNewFolderName('');
      refresh();
    } catch (err) {
      toast.error(t('mediaFolders.createFailed', { name, msg: err instanceof Error ? err.message : String(err) }));
    }
  };

  const askDeleteFolder = async (name: string) => {
    const full = joinPath(path, name);
    setFolderToDelete({ path: full, name: folderLabel(name, path) });
    setFolderFileCount(null);
    try {
      setFolderFileCount(await countFiles(full));
    } catch {
      setFolderFileCount(null);
    }
  };

  const confirmDeleteFolder = async () => {
    if (!folderToDelete) return;
    setDeletingFolder(true);
    try {
      await removeFolder(folderToDelete.path);
      setFolderToDelete(null);
      refresh();
    } catch (err) {
      toast.error(t('mediaFolders.deleteFailed', { name: folderToDelete.name, msg: err instanceof Error ? err.message : String(err) }));
    }
    setDeletingFolder(false);
  };

  // `instructors/` itself and the instructors' own base folder are never deleted from here
  const canDeleteFolder = (name: string): boolean => {
    const full = joinPath(path, name);
    return full !== INSTRUCTORS_DIR;
  };
  const createProbe = createFolderError(path, 'x', viewer);

  const handleCopy = (url: string, name: string) => {
    navigator.clipboard.writeText(url);
    setCopiedId(name);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const selectMode = !!onSelect;

  return (
    <>
      <div
        data-testid="media-drop-zone"
        className={`min-h-full rounded-lg ${dragOver ? 'outline-dashed outline-2 -outline-offset-2 outline-accent bg-accent/5' : ''}`}
        onDragOver={(e) => {
          if (!dragHasFiles(e.dataTransfer)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy'; // also when it is refused: the drop then says why
          setDragOver(canUpload && !uploading);
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false); }}
        onDrop={handleDrop}
      >
      {/* Breadcrumbs */}
      <nav aria-label={t('mediaFolders.breadcrumbs')} className="mb-3 flex flex-wrap items-center gap-1 text-sm">
        {breadcrumbs(path, viewer).map((crumb, i, all) => (
          <span key={crumb.path} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />}
            {i === all.length - 1 ? (
              <span className="font-medium" aria-current="page">{crumbLabel(crumb.path, crumb.name)}</span>
            ) : (
              <button type="button" className="text-muted-foreground hover:text-foreground hover:underline" onClick={() => setPath(crumb.path)}>
                {crumbLabel(crumb.path, crumb.name)}
              </button>
            )}
          </span>
        ))}
      </nav>

      {/* Upload and new folder */}
      <div className="flex items-center gap-2">
        {/* aria-disabled while uploading: a disabled button would lose keyboard focus */}
        <Button
          ref={uploadButtonRef}
          size="sm"
          variant="outline"
          onClick={() => { if (!uploading) fileInputRef.current?.click(); }}
          disabled={!canUpload}
          aria-disabled={uploading || undefined}
          className="gap-1.5 aria-disabled:opacity-50"
        >
          {uploading
            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
            : <Upload className="w-3.5 h-3.5" />
          }
          {uploading ? t('media.uploading') : t('media.upload')}
        </Button>
        {createProbe !== 'not_allowed' && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setNewFolderOpen(true)}
            disabled={createProbe === 'too_deep'}
            title={createProbe === 'too_deep' ? t('mediaFolders.error.too_deep', { max: 3 }) : undefined}
            className="gap-1.5"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            {t('mediaFolders.new')}
          </Button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          aria-label={t('media.upload')}
          onChange={handleChoose}
        />
      </div>
      {canUpload && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('media.dropHint', { max: MAX_UPLOAD_FILES })}{selectMode && ` ${t('media.pickHint')}`}
        </p>
      )}
      <MediaUploadStatus state={uploads} onRetry={retryUploads} onDismiss={dismissResult} />

      {/* Folders */}
      {folders.length > 0 && (
        <ul className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label={t('mediaFolders.list')}>
          {folders.map((folder) => (
            <li key={folder.name} className="group flex items-center gap-1 rounded-lg border border-border bg-muted/40 pr-1">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm hover:text-accent"
                onClick={() => setPath(joinPath(path, folder.name))}
              >
                <Folder className="w-4 h-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{folderLabel(folder.name, path)}</span>
              </button>
              {canDeleteFolder(folder.name) && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                  aria-label={t('mediaFolders.deleteLabel', { name: folderLabel(folder.name, path) })}
                  onClick={() => void askDeleteFolder(folder.name)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Grid */}
      <div className="mt-4">
        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
          </div>
        ) : files.length === 0 && folders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <ImageOff className="w-12 h-12 text-muted-foreground/30 mb-3" />
            <p className="text-muted-foreground font-medium">{t('media.empty')}</p>
            <p className="text-sm text-muted-foreground mt-1">{t('media.emptyHint')}</p>
          </div>
        ) : files.length === 0 ? null : (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
            {files.map(file => {
              const url = getPublicUrl(file.name);
              return (
                <div
                  key={file.name}
                  className={`group relative bg-muted rounded-lg overflow-hidden aspect-square ${
                    selectMode ? 'cursor-pointer hover:ring-2 hover:ring-accent transition-all' : ''
                  }`}
                  onClick={() => selectMode && onSelect(url)}
                >
                  {/* Thumbnail */}
                  <img
                    src={url}
                    alt={file.name}
                    className="w-full h-full object-cover"
                    loading="lazy"
                    draggable={false} // some browsers treat a dragged image as a file: it would be uploaded again
                  />

                  {/* Overlay with actions */}
                  <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center gap-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                    {selectMode ? (
                      <Button size="sm" className="h-7 text-xs gap-1" onClick={(e) => { e.stopPropagation(); onSelect(url); }}>
                        {t('media.select')}
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 text-xs gap-1 w-24"
                          onClick={(e) => { e.stopPropagation(); handleCopy(url, file.name); }}
                        >
                          {copiedId === file.name
                            ? <><Check className="w-3 h-3" /> {t('media.copied')}</>
                            : <><Copy className="w-3 h-3" /> {t('media.copyUrl')}</>
                          }
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-7 text-xs gap-1 w-24"
                          onClick={(e) => { e.stopPropagation(); handleDelete(file.name); }}
                          disabled={deletingId === file.name}
                        >
                          {deletingId === file.name
                            ? <Loader2 className="w-3 h-3 animate-spin" />
                            : <><Trash2 className="w-3 h-3" /> {t('common.delete')}</>
                          }
                        </Button>
                      </>
                    )}
                  </div>

                  {/* Select mode: checkmark overlay on hover */}
                  {selectMode && (
                    <div className="absolute inset-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 flex items-center justify-center transition-opacity pointer-events-none">
                      <div className="w-8 h-8 rounded-full bg-accent flex items-center justify-center">
                        <Check className="w-4 h-4 text-accent-foreground" />
                      </div>
                    </div>
                  )}

                  {/* Filename */}
                  <div className="absolute bottom-0 left-0 right-0 bg-black/60 px-2 py-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                    <p className="text-white text-[10px] truncate">{file.name.replace(/^\d+-/, '')}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
      </div>

      <Dialog open={newFolderOpen} onOpenChange={(o) => { setNewFolderOpen(o); if (!o) setNewFolderName(''); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('mediaFolders.new')}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => { e.preventDefault(); void handleCreateFolder(); }}
          >
            <Input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder={t('mediaFolders.namePlaceholder')}
              aria-label={t('mediaFolders.name')}
              maxLength={50}
            />
            <p className="text-xs text-muted-foreground">{t('mediaFolders.nameHint')}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setNewFolderOpen(false)}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={!newFolderName.trim()}>{t('mediaFolders.create')}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={folderToDelete !== null} onOpenChange={(o) => { if (!o && !deletingFolder) setFolderToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('mediaFolders.deleteTitle', { name: folderToDelete?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>
              {folderFileCount === null
                ? t('mediaFolders.deleteCounting')
                : t('mediaFolders.deleteDesc', { count: folderFileCount })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingFolder}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingFolder || folderFileCount === null}
              onClick={(e) => { e.preventDefault(); void confirmDeleteFolder(); }}
            >
              {t('mediaFolders.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function MediaLibrary({ open, onClose, onSelect, inline }: MediaLibraryProps) {
  const { t } = useTranslation('admin');
  if (inline) {
    return <MediaLibraryContent onSelect={onSelect} enabled={true} />;
  }

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="font-display">{t('media.title')}</DialogTitle>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto">
          <MediaLibraryContent onSelect={onSelect} enabled={open} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
