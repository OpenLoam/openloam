import type { CcProfile } from './constants';
import { XML_DECLARATION, escapeXml } from './xml';
import type { QuizQuestionV1 } from '../schema';

const text = (s: string) => `<material><mattext texttype="text/plain">${escapeXml(s)}</mattext></material>`;

const metaField = (label: string, entry: string) =>
  `<qtimetadatafield><fieldlabel>${label}</fieldlabel><fieldentry>${entry}</fieldentry></qtimetadatafield>`;

/**
 * Quiz → QTI 1.2 (the CC profile for the chosen version): multiple-choice questions with one correct answer. The explanation
 * is shown as feedback after answering. Everything is plain text (escaped), no HTML.
 */
export function buildQtiAssessment(profile: CcProfile, ident: string, title: string, questions: QuizQuestionV1[]): string {
  const items = questions
    .map((q, qi) => {
      const qid = `${ident}_q${qi + 1}`;
      const options = q.options
        .map((o, oi) => `<response_label ident="${qid}_o${oi + 1}">${text(o)}</response_label>`)
        .join('');
      const feedback = q.explanation
        ? `<itemfeedback ident="${qid}_fb"><flow_mat>${text(q.explanation)}</flow_mat></itemfeedback>`
        : '';
      const feedbackCond = q.explanation
        ? `<respcondition continue="Yes"><conditionvar><other/></conditionvar><displayfeedback feedbacktype="Response" linkrefid="${qid}_fb"/></respcondition>`
        : '';
      return (
        `<item ident="${qid}" title="${escapeXml(q.question.slice(0, 80))}">` +
        `<itemmetadata><qtimetadata>${metaField('cc_profile', 'cc.multiple_choice.v0p1')}</qtimetadata></itemmetadata>` +
        `<presentation>${text(q.question)}<response_lid ident="${qid}_r" rcardinality="Single"><render_choice>${options}</render_choice></response_lid></presentation>` +
        `<resprocessing><outcomes><decvar maxvalue="100" minvalue="0" varname="SCORE" vartype="Decimal"/></outcomes>` +
        feedbackCond +
        `<respcondition continue="No"><conditionvar><varequal respident="${qid}_r">${qid}_o${q.correctIndex + 1}</varequal></conditionvar>` +
        `<setvar action="Set" varname="SCORE">100</setvar></respcondition></resprocessing>` +
        feedback +
        `</item>`
      );
    })
    .join('\n');
  return (
    XML_DECLARATION +
    `<questestinterop xmlns="${profile.ns.qti}" xmlns:xsi="${profile.ns.xsi}" xsi:schemaLocation="${profile.schemaLocation.qti}">` +
    `<assessment ident="${ident}" title="${escapeXml(title)}"><qtimetadata>${metaField('cc_profile', 'cc.exam.v0p1')}${metaField('cc_maxattempts', 'unlimited')}</qtimetadata><section ident="${ident}_s">\n${items}\n</section></assessment></questestinterop>\n`
  );
}

/** Web link (imswl_xmlv1p1 or imswl_xmlv1p3). */
export function buildWebLink(profile: CcProfile, title: string, url: string): string {
  return (
    XML_DECLARATION +
    `<webLink xmlns="${profile.ns.webLink}" xmlns:xsi="${profile.ns.xsi}" xsi:schemaLocation="${profile.schemaLocation.webLink}">` +
    `<title>${escapeXml(title)}</title><url href="${escapeXml(url)}" target="_blank"/></webLink>\n`
  );
}
