import { sanitizeHref } from '@/lib/navigation';

/** Types we verify via `verifyOtp({ token_hash, type })`. */
export const CONFIRM_TYPES = ['signup', 'recovery', 'email_change', 'magiclink', 'invite'] as const;
export type ConfirmType = (typeof CONFIRM_TYPES)[number];

/** Where the user is sent when the email does not specify `next` (or specifies something unsafe). */
export const DEFAULT_NEXT: Record<ConfirmType, string> = {
  signup: '/app',
  recovery: '/nytt-losenord',
  email_change: '/app/profil',
  magiclink: '/app',
  invite: '/nytt-losenord',
};

export interface ConfirmParams {
  tokenHash: string;
  type: ConfirmType;
  next: string;
}

export function isConfirmType(v: unknown): v is ConfirmType {
  return typeof v === 'string' && (CONFIRM_TYPES as readonly string[]).includes(v);
}

/** Internal paths only (`/…`, not `//` or `/\`); everything else ⇒ the default for the type. */
export function resolveNext(raw: string | null | undefined, type: ConfirmType): string {
  const safe = sanitizeHref(raw);
  if (!safe || safe.external) return DEFAULT_NEXT[type];
  // The link must not send the user back into the verification.
  if (safe.href === '/auth/confirm' || safe.href.startsWith('/auth/confirm?')) return DEFAULT_NEXT[type];
  return safe.href;
}

/** `null` when token_hash is missing/implausible or the type is not supported. */
export function parseConfirmParams(search: string | URLSearchParams): ConfirmParams | null {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const tokenHash = (p.get('token_hash') ?? '').trim();
  const type = p.get('type');
  if (!tokenHash || tokenHash.length > 512 || !/^[\w-]+$/.test(tokenHash)) return null;
  if (!isConfirmType(type)) return null;
  return { tokenHash, type, next: resolveNext(p.get('next'), type) };
}
