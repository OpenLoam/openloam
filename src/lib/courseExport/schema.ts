import { parseTrailerCaptions } from '@/lib/trailerCaptions';
import { z } from 'zod';

/**
 * Format version 1. A RELEASED SCHEMA IS NEVER CHANGED: new fields are added as optional
 * with a default value, anything else requires a new version + migration.
 */
export const FORMAT_NAME = 'course-package';
/**
 * Older name for the same format (files exported before 2026-11-29). Read as
 * FORMAT_NAME; the content is identical, so the version is not bumped. Never remove.
 */
export const LEGACY_FORMAT_NAMES = ['jensm-course'] as const;
export const CURRENT_VERSION = 1;

export const KNOWN_LESSON_TYPES = ['text', 'video', 'quiz', 'coaching', 'webinar'] as const;

/** http(s) only. Blocks e.g. `javascript:` URLs in fields that become links/iframes. */
const httpUrl = z
  .string()
  .max(2048)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
      return false;
    }
  }, '[invalidUrl]');

const optUrl = httpUrl.nullable().optional();
const slugField = z.string().min(1).max(200).regex(/^[a-z0-9][a-z0-9-]*$/, '[invalidSlug]');
const assetRef = z.string().max(512).regex(/^asset:assets\/[A-Za-z0-9._-]+$/);

/** Either an asset reference or an external http(s) URL. */
const fileRef = z.union([assetRef, httpUrl]);

export const quizQuestionV1 = z
  .object({
    id: z.string().max(100).optional(),
    question: z.string().max(2000),
    options: z.array(z.string().max(1000)).min(1).max(20),
    correctIndex: z.number().int().min(0).max(19),
    explanation: z.string().max(4000).default(''),
    shuffle: z.boolean().optional(),
    showCount: z.number().int().min(2).max(20).optional(),
  })
  .refine((q) => q.correctIndex < q.options.length, '[correctIndex]');

export const attachmentV1 = z.object({
  name: z.string().min(1).max(300),
  file: fileRef,
  mime: z.string().max(200).default(''),
  size: z.number().int().min(0).default(0),
});

export const lessonV1 = z.object({
  ref: z.string().max(100).optional(),
  title: z.string().min(1).max(300),
  slug: slugField,
  /** Free string: unknown types are handled by the import (skipped with a warning). */
  type: z.string().min(1).max(50),
  videoUrl: optUrl,
  html: z.string().max(2_000_000).nullable().optional(),
  text: z.string().max(2_000_000).nullable().optional(),
  quiz: z.object({ questions: z.array(quizQuestionV1).max(200) }).optional(),
  isFreePreview: z.boolean().default(false),
  reflection: z
    .object({ enabled: z.boolean().default(false), question: z.string().max(2000).nullable().optional() })
    .prefault({ enabled: false }),
  attachments: z.array(attachmentV1).max(100).default([]),
  discordThread: z.boolean().default(false),
  coachingBookingUrl: optUrl,
  webinar: z.object({ recordedUrl: optUrl }).optional(),
});

export const moduleV1 = z.object({
  ref: z.string().max(100).optional(),
  title: z.string().min(1).max(300),
  drip: z
    .object({
      afterDays: z.number().int().min(0).max(3650).nullable().optional(),
      from: z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)), '[invalidDate]').nullable().optional(),
      sendReminderEmail: z.boolean().default(false),
    })
    .prefault({ sendReminderEmail: false }),
  goalsEnabled: z.boolean().default(false),
  lessons: z.array(lessonV1).max(500),
});

export const courseV1 = z.object({
  ref: z.string().max(100).optional(),
  title: z.string().min(1).max(300),
  slug: slugField,
  language: z.string().regex(/^[a-z]{2,3}$/).default('sv'),
  description: z.string().max(100_000).nullable().optional(),
  coverImage: fileRef.nullable().optional(),
  trailerUrl: optUrl,
  /** Captions for a trailer that is a video file, as WebVTT. */
  trailerCaptions: z.object({ lang: z.string(), vtt: z.string() })
    .refine((c) => parseTrailerCaptions(c) !== null, '[invalidCaptions]').nullable().optional(),
  courseGoalEnabled: z.boolean().default(false),
  pricing: z
    .object({
      isFree: z.boolean().default(true),
      priceCents: z.number().int().min(0).max(100_000_000).default(0),
      companyPriceCents: z.number().int().min(0).max(100_000_000).nullable().default(null),
      currency: z.string().regex(/^[A-Z]{3}$/).default('SEK'),
      coachingPriceCents: z.number().int().min(0).max(100_000_000).default(0),
      coachingCalUrl: z.union([httpUrl, z.literal('')]).default(''),
    })
    .prefault({}),
  modules: z.array(moduleV1).max(200),
});

export const manifestV1 = z.object({
  format: z.enum([FORMAT_NAME, ...LEGACY_FORMAT_NAMES]),
  version: z.number().int().min(1),
  exportedAt: z.string().max(40).optional(),
  source: z.object({ site: z.string().max(300).optional(), appVersion: z.string().max(100).optional() }).optional(),
  assets: z
    .record(
      z.string().max(512),
      z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int().min(0), mime: z.string().max(200) }),
    )
    .prefault({}),
});

export type CourseDocV1 = z.infer<typeof courseV1>;
export type ModuleDocV1 = z.infer<typeof moduleV1>;
export type LessonDocV1 = z.infer<typeof lessonV1>;
export type ManifestV1 = z.infer<typeof manifestV1>;
export type QuizQuestionV1 = z.infer<typeof quizQuestionV1>;

/** The latest document format that the export writes and the import works with. */
export type CourseDoc = CourseDocV1;
export type Manifest = ManifestV1;

/**
 * Conversion chain: `MIGRATIONS[n]` turns a v{n} document into v{n+1}.
 * Empty as long as only v1 exists. Add `1: migrateV1toV2` etc. here at the next bump.
 */
export const MIGRATIONS: Record<number, (doc: unknown) => unknown> = {};

/** Frozen schema per format version. */
// In zod 4, ZodTypeAny parses to unknown (v3: any); the latest schema defines the document type.
export const COURSE_SCHEMAS: Record<number, z.ZodType<CourseDoc, unknown>> = { 1: courseV1 };

/**
 * Keys in `raw` that the schema does not know about (zod silently drops them).
 * Used to warn instead of losing data without saying so.
 */
export function findUnknownKeys(raw: unknown, parsed: unknown, path = ''): string[] {
  if (Array.isArray(raw) && Array.isArray(parsed)) {
    return raw.flatMap((r, i) => findUnknownKeys(r, parsed[i], `${path}[${i}]`));
  }
  if (raw && parsed && typeof raw === 'object' && typeof parsed === 'object' && !Array.isArray(raw)) {
    const r = raw as Record<string, unknown>;
    const p = parsed as Record<string, unknown>;
    const out: string[] = [];
    for (const key of Object.keys(r)) {
      if (!(key in p)) out.push(`${path ? path + '.' : ''}${key}`);
      else out.push(...findUnknownKeys(r[key], p[key], `${path ? path + '.' : ''}${key}`));
    }
    return out;
  }
  return [];
}
