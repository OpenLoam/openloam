import type { CourseDoc } from '../schema';
import type { CcVersion } from './constants';
import { CC_LABELS, fill, type CcLang } from './labels';
import { escapeXml } from './xml';

type Stats = { modules: number; lessons: number; pages: number; quizzes: number; files: number };

const list = (items: string[]) => `<ul>${items.map((i) => `<li>${escapeXml(i)}</li>`).join('')}</ul>`;

/** README.html: describes what was translated and what is not carried over (nothing disappears silently). */
export function buildReadme(opts: { doc: CourseDoc; lang: CcLang; version: CcVersion; stats: Stats; keptAsLinks: string[] }): string {
  const { doc, lang, version, stats, keptAsLinks } = opts;
  const L = CC_LABELS[lang];
  const lessons = doc.modules.flatMap((m) => m.lessons);
  const titles = (pred: (l: CourseDoc['modules'][number]['lessons'][number]) => boolean) =>
    lessons.filter(pred).map((l) => l.title);

  const specific: Array<[string, string[]]> = [
    [L.drip, doc.modules.filter((m) => m.drip.afterDays != null || m.drip.from).map((m) => m.title)],
    [L.coachingLessons, titles((l) => l.type === 'coaching')],
    [L.webinarLessons, titles((l) => l.type === 'webinar')],
    [L.reflectionLessons, titles((l) => !!l.reflection?.enabled)],
    [L.discordLessons, titles((l) => l.discordThread)],
    [L.freeLessons, titles((l) => l.isFreePreview)],
    [L.unknownLessons, titles((l) => !['text', 'video', 'quiz', 'coaching', 'webinar'].includes(l.type))],
    [L.emptyQuizzes, titles((l) => l.type === 'quiz' && (l.quiz?.questions.length ?? 0) === 0)],
    [L.keptLinks, keptAsLinks],
  ];
  const blocks = specific
    .filter(([, items]) => items.length > 0)
    .map(([heading, items]) => `<p>${escapeXml(heading)}</p>${list(items)}`);
  if (!doc.pricing.isFree && doc.pricing.priceCents > 0) {
    blocks.unshift(
      `<p>${escapeXml(fill(L.paid, { price: (doc.pricing.priceCents / 100).toFixed(2), currency: doc.pricing.currency }))}</p>`,
    );
  }

  return (
    `<!DOCTYPE html>\n<html lang="${lang}"><head><meta charset="utf-8"/><title>${escapeXml(L.readmeTitle)}</title></head>\n<body>\n` +
    `<h1>${escapeXml(L.readmeTitle)}</h1>\n<p>${escapeXml(fill(L.readmeIntro, { title: doc.title, version }) + (version === '1.1' ? ` ${L.versionNote11}` : ''))}</p>\n` +
    `<h2>${escapeXml(L.stats)}</h2>\n<p>${escapeXml(fill(L.statsLine, stats))}</p>\n` +
    `<h2>${escapeXml(L.mapping)}</h2>\n${list([L.mapModules, L.mapText, L.mapAttachments, L.mapQuiz])}\n` +
    `<h2>${escapeXml(L.notIncluded)}</h2>\n${list([L.niPricing, L.niDrip, L.niCoaching, L.niWebinar, L.niReflection, L.niDiscord, L.niOther, L.niQuiz])}\n` +
    `<h2>${escapeXml(L.inThisCourse)}</h2>\n${blocks.length ? blocks.join('\n') : `<p>${escapeXml(L.none)}</p>`}\n` +
    `</body></html>\n`
  );
}
