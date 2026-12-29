import { supabase } from '@/integrations/supabase/client';
import { MEDIA_UPLOAD_OPTIONS, uploadPath } from '@/lib/mediaFolders';
import { prepareImage } from '@/lib/prepareImage';
import { createUploadQueue, type FinishedCallback } from '@/lib/uploadQueue';
import { toast } from 'sonner';

/** Most files in one batch. */
export const MAX_UPLOAD_FILES = 50;

let lastStamp = 0;
/**
 * The time stamp in front of the file name, never the same twice in this tab: two files with the same
 * name in one batch get different paths.
 */
export function uniqueStamp(now: number = Date.now()): number {
  lastStamp = Math.max(now, lastStamp + 1);
  return lastStamp;
}

/** All messages about uploads share one id, so that they replace each other and can be taken away. */
export const UPLOAD_TOAST_ID = 'media-uploads';

/** The user whose files are in the queue. Signing out is no page load, so the queue would outlive the user. */
let owner: string | null = null;

const dropUploads = () => {
  owner = null;
  queue.reset(); // also removes the leave warning, through the subscription below
  toast.dismiss(UPLOAD_TOAST_ID);
};

let watching = false;
/** Started with the first batch. The callback must stay free of Supabase calls: they can deadlock in there. */
function watchUser() {
  if (watching) return;
  watching = true;
  supabase.auth.onAuthStateChange((event, session) => {
    // INITIAL_SESSION also comes without a session when a token could not be refreshed (offline)
    if (event === 'INITIAL_SESSION' || owner === null) return;
    // The same user again (token refresh, tab in focus) changes nothing
    if (session?.user.id !== owner) dropUploads();
  });
}

async function uploadToMedia(file: File, folder: string, signal: AbortSignal): Promise<void> {
  const uploader = owner;
  const { data, error: sessionError } = await supabase.auth.getSession();
  signal.throwIfAborted();
  if (sessionError) throw sessionError; // e.g. offline: an ordinary failure that can be tried again
  if (!uploader || data.session?.user.id !== uploader) {
    dropUploads();
    throw new Error('The user has changed');
  }
  const { error } = await supabase.storage
    .from('media')
    .upload(uploadPath(folder, file.name, uniqueStamp()), file, MEDIA_UPLOAD_OPTIONS);
  if (error) throw error;
}

/**
 * The media library's uploads. Shared by the whole tab, not owned by the component: closing the dialog
 * or changing admin tab does not lose the files that are waiting, and an opened library shows how far
 * they have come. Each batch belongs to the user who started it and is dropped when that user signs out.
 */
const queue = createUploadQueue({ prepare: (file) => prepareImage(file), upload: uploadToMedia });

export const mediaUploads = {
  getState: queue.getState,
  subscribe: queue.subscribe,
  clear: queue.clear,
  /** Starts a batch that belongs to `userId`. */
  start: (files: File[], folder: string, userId: string, onFinished?: FinishedCallback): boolean => {
    if (queue.getState().running || files.length === 0) return false;
    watchUser();
    toast.dismiss(UPLOAD_TOAST_ID);
    owner = userId;
    return queue.start(files, folder, onFinished);
  },
  /** Tries the failed files again, but only for the user who chose them. */
  retryFailed: (userId: string, onFinished?: FinishedCallback): boolean => {
    if (userId !== owner) {
      dropUploads();
      return false;
    }
    toast.dismiss(UPLOAD_TOAST_ID);
    return queue.retryFailed(onFinished);
  },
};

const warnBeforeLeaving = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
mediaUploads.subscribe(() => {
  if (mediaUploads.getState().running) window.addEventListener('beforeunload', warnBeforeLeaving);
  else window.removeEventListener('beforeunload', warnBeforeLeaving);
});

const IMAGE_NAME = /\.(jpe?g|png|gif|webp|avif|heic|heif|tiff?|bmp|svg)$/i;

/** Same files as the button's `accept="image/*"`. Some systems give HEIC no type, so the name decides then. */
export function isImageFile(file: File): boolean {
  return file.type ? file.type.startsWith('image/') : IMAGE_NAME.test(file.name);
}

export interface DroppedFiles {
  images: File[];
  /** Names of dropped folders and files that are not images. */
  skipped: string[];
}

/** Must be called directly in the drop handler: the browser empties the DataTransfer afterwards. */
export function readDrop(data: Pick<DataTransfer, 'items' | 'files'>): DroppedFiles {
  const folders = new Set<File>();
  let files = Array.from(data.files ?? []);
  const items = Array.from(data.items ?? []).filter((item) => item.kind === 'file');
  if (items.length > 0) {
    files = [];
    for (const item of items) {
      const file = item.getAsFile();
      if (!file) continue;
      files.push(file);
      if (item.webkitGetAsEntry?.()?.isDirectory) folders.add(file);
    }
  }
  const images = files.filter((file) => !folders.has(file) && isImageFile(file));
  return { images, skipped: files.filter((file) => !images.includes(file)).map((file) => file.name) };
}

export function dragHasFiles(data: Pick<DataTransfer, 'types'> | null): boolean {
  return Array.from(data?.types ?? []).includes('Files');
}
