import { strToU8, zipSync } from 'fflate';

/**
 * Small, home-made Common Cartridge packages for the tests. They resemble what
 * Canvas and Moodle write (namespaces, resource types, `$IMS-CC-FILEBASE$`,
 * QTI structure) but contain no real course data.
 */
// Minimal valid PNG (signature, IHDR, IEND), so that the import's metadata stripping accepts it.
const pngChunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
export const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...pngChunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), ...pngChunk('IEND', [])]);
export const PDF = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 9, 9]);

export function zipOf(files: Record<string, string | Uint8Array>): Uint8Array {
  const out: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(files)) out[k] = typeof v === 'string' ? strToU8(v) : v;
  return zipSync(out);
}

const CP = 'http://www.imsglobal.org/xsd/imsccv1p1/imscp_v1p1';

export function manifest(opts: {
  ns?: string; version?: string; title?: string; lang?: string | null; org: string; resources: string; extraHead?: string;
}): string {
  return `${opts.extraHead ?? ''}<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="M1" xmlns="${opts.ns ?? CP}" xmlns:lom="http://ltsc.ieee.org/xsd/imsccv1p1/LOM/manifest">
<metadata><schema>IMS Common Cartridge</schema><schemaversion>${opts.version ?? '1.1.0'}</schemaversion>
<lom:lom><lom:general><lom:title><lom:string${opts.lang === null ? '' : ` language="${opts.lang ?? 'en-US'}"`}>${opts.title ?? 'Canvas course'}</lom:string></lom:title></lom:general></lom:lom></metadata>
<organizations><organization identifier="org_1" structure="rooted-hierarchy">${opts.org}</organization></organizations>
<resources>${opts.resources}</resources>
</manifest>`;
}

const canvasQuiz = `<?xml version="1.0" encoding="UTF-8"?>
<questestinterop xmlns="http://www.imsglobal.org/xsd/ims_qtiasiv1p2"><assessment ident="g1" title="Canvas quiz"><section ident="root_section">
<item ident="q1" title="Question">
 <itemmetadata><qtimetadata><qtimetadatafield><fieldlabel>question_type</fieldlabel><fieldentry>multiple_choice_question</fieldentry></qtimetadatafield></qtimetadata></itemmetadata>
 <presentation><material><mattext texttype="text/html">&lt;div&gt;&lt;p&gt;What is 2+2?&lt;/p&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;/div&gt;</mattext></material>
 <response_lid ident="response1" rcardinality="Single"><render_choice>
  <response_label ident="a1"><material><mattext texttype="text/plain">3</mattext></material></response_label>
  <response_label ident="a2"><material><mattext texttype="text/plain">4</mattext></material></response_label>
 </render_choice></response_lid></presentation>
 <resprocessing><outcomes><decvar maxvalue="100" minvalue="0" varname="SCORE" vartype="Decimal"/></outcomes>
  <respcondition continue="No"><conditionvar><varequal respident="response1">a2</varequal></conditionvar><setvar varname="SCORE" action="Set">100</setvar></respcondition>
 </resprocessing>
 <itemfeedback ident="general_fb"><flow_mat><material><mattext texttype="text/html">&lt;p&gt;Four, obviously.&lt;/p&gt;</mattext></material></flow_mat></itemfeedback>
</item>
<item ident="q2" title="Multi">
 <itemmetadata><qtimetadata><qtimetadatafield><fieldlabel>question_type</fieldlabel><fieldentry>multiple_answers_question</fieldentry></qtimetadatafield></qtimetadata></itemmetadata>
 <presentation><material><mattext texttype="text/plain">Pick all</mattext></material>
 <response_lid ident="response1" rcardinality="Multiple"><render_choice><response_label ident="x"><material><mattext>X</mattext></material></response_label><response_label ident="y"><material><mattext>Y</mattext></material></response_label></render_choice></response_lid></presentation>
</item>
<item ident="q3" title="Essay">
 <presentation><material><mattext texttype="text/plain">Write an essay</mattext></material><response_str ident="response1" rcardinality="Single"><render_fib/></response_str></presentation>
</item>
</section></assessment></questestinterop>`;

/** Canvas-like package: module with page, link, LTI, discussion, quiz, file and unknown resource. */
export function canvasLike(): Uint8Array {
  const org = `<item identifier="LearningModules">
 <item identifier="m1"><title>Week 1</title>
  <item identifier="i1" identifierref="r_page"><title>Intro page</title></item>
  <item identifier="i2" identifierref="r_link"><title>Read more</title></item>
  <item identifier="i3" identifierref="r_lti"><title>Tool</title></item>
  <item identifier="i4" identifierref="r_disc"><title>Discuss</title></item>
  <item identifier="i5" identifierref="r_quiz"><title>Quiz 1</title></item>
  <item identifier="i6" identifierref="r_pdf"><title>Syllabus</title></item>
  <item identifier="i7" identifierref="r_unknown"><title>Mystery</title></item>
  <item identifier="sub" ><title>Subheader</title><item identifier="i8" identifierref="r_page2"><title>Nested page</title></item></item>
 </item>
 <item identifier="m2"><title>Week 2</title></item>
</item>`;
  const res = `
<resource identifier="r_page" type="webcontent" href="wiki_content/intro.html"><file href="wiki_content/intro.html"/></resource>
<resource identifier="r_page2" type="webcontent" href="wiki_content/nested.html"><file href="wiki_content/nested.html"/></resource>
<resource identifier="r_link" type="imswl_xmlv1p1"><file href="web_resources/link.xml"/></resource>
<resource identifier="r_lti" type="imsbasiclti_xmlv1p0"><file href="lti/tool.xml"/></resource>
<resource identifier="r_disc" type="imsdt_xmlv1p1"><file href="disc/topic.xml"/></resource>
<resource identifier="r_quiz" type="imsqti_xmlv1p2/imscc_xmlv1p1/assessment"><file href="q1/assessment_qti.xml"/></resource>
<resource identifier="r_pdf" type="webcontent" href="web_resources/Files/syllabus.pdf"><file href="web_resources/Files/syllabus.pdf"/></resource>
<resource identifier="r_unknown" type="something/odd_v9"><file href="odd.bin"/></resource>`;
  return zipOf({
    'imsmanifest.xml': manifest({ org, resources: res }),
    'wiki_content/intro.html': `<html><head><title>Intro</title></head><body><h1>Intro page</h1>
<p>Hello <b>world</b></p><img src="$IMS-CC-FILEBASE$/Uploaded%20Media/pic.png" alt="pic">
<a href="$IMS-CC-FILEBASE$/Files/syllabus.pdf">The syllabus</a>
<a href="$WIKI_REFERENCE$/pages/other">Other page</a>
<a href="https://example.com/ok">External</a></body></html>`,
    'wiki_content/nested.html': '<p>Nested</p>',
    'web_resources/link.xml': `<?xml version="1.0"?><webLink xmlns="http://www.imsglobal.org/xsd/imsccv1p1/imswl_v1p1"><title>Read more</title><url href="https://example.org/read"/></webLink>`,
    'lti/tool.xml': `<?xml version="1.0"?><cartridge_basiclti_link xmlns="http://www.imsglobal.org/xsd/imslticc_v1p0" xmlns:blti="http://www.imsglobal.org/xsd/imsbasiclti_v1p0"><blti:title>Tool</blti:title><blti:launch_url>https://tool.example.com/launch</blti:launch_url></cartridge_basiclti_link>`,
    'disc/topic.xml': `<?xml version="1.0"?><topic xmlns="http://www.imsglobal.org/xsd/imsccv1p1/imsdt_v1p1"><title>Discuss</title><text texttype="text/html">&lt;p&gt;What do you think?&lt;/p&gt;</text></topic>`,
    'q1/assessment_qti.xml': canvasQuiz,
    'web_resources/Uploaded Media/pic.png': PNG,
    'web_resources/Files/syllabus.pdf': PDF,
    'odd.bin': new Uint8Array([1]),
  });
}

/** Moodle-like package: sections directly under the root, page with relative image, weblink 1p3, Moodle QTI. */
export function moodleLike(): Uint8Array {
  const org = `<item identifier="root">
 <item identifier="sec1"><title>Topic 1</title>
  <item identifier="a1" identifierref="p1"><title>Page one</title></item>
  <item identifier="a2" identifierref="l1"><title>A link</title></item>
  <item identifier="a3" identifierref="qz"><title>Moodle quiz</title></item>
 </item></item>`;
  const res = `
<resource identifier="p1" type="webcontent" href="course/page1.html"><file href="course/page1.html"/><file href="course/img/a.png"/></resource>
<resource identifier="l1" type="imswl_xmlv1p3"><file href="course/l1.xml"/></resource>
<resource identifier="qz" type="imsqti_xmlv1p2/imscc_xmlv1p3/assessment"><file href="course/qz.xml"/></resource>`;
  const item = (id: string, q: string, correct: string, others: string[]) => `<item ident="${id}" title="${q}">
<itemmetadata><qtimetadata><qtimetadatafield><fieldlabel>cc_profile</fieldlabel><fieldentry>cc.multiple_choice.v0p1</fieldentry></qtimetadatafield></qtimetadata></itemmetadata>
<presentation><material><mattext texttype="text/html">&lt;p&gt;${q}&lt;/p&gt;</mattext></material><response_lid ident="r" rcardinality="Single"><render_choice>
${[correct, ...others].map((o, i) => `<response_label ident="${id}_${i}"><material><mattext texttype="text/plain">${o}</mattext></material></response_label>`).join('')}
</render_choice></response_lid></presentation>
<resprocessing><outcomes><decvar/></outcomes>
<respcondition title="Correct" continue="No"><conditionvar><varequal respident="r">${id}_0</varequal></conditionvar><setvar varname="SCORE" action="Set">100</setvar></respcondition>
<respcondition title="Wrong" continue="No"><conditionvar><not><varequal respident="r">${id}_0</varequal></not></conditionvar><setvar varname="SCORE" action="Set">0</setvar></respcondition>
</resprocessing></item>`;
  return zipOf({
    'imsmanifest.xml': manifest({ ns: 'http://www.imsglobal.org/xsd/imsccv1p3/imscp_v1p1', version: '1.3.0', title: 'Moodle course', org, resources: res }),
    'course/page1.html': '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd"><html><body><p>Moodle text</p><img src="img/a.png"></body></html>',
    'course/img/a.png': PNG,
    'course/l1.xml': `<?xml version="1.0"?><webLink xmlns="http://www.imsglobal.org/xsd/imsccv1p3/imswl_v1p3"><title>A link</title><url href="https://example.net/"/></webLink>`,
    'course/qz.xml': `<?xml version="1.0"?><questestinterop><assessment ident="qz" title="Moodle quiz"><section ident="s">${item('q1', 'Capital of Sweden?', 'Stockholm', ['Oslo', 'Berlin'])}</section></assessment></questestinterop>`,
  });
}

/* ───────────────────────────── malicious variants ───────────────────────────── */

const simpleOrg = (items: string) => `<item identifier="root"><item identifier="s1"><title>Mod</title>${items}</item></item>`;
const li = (n: number, ref: string, title = `L${n}`) => `<item identifier="i${n}" identifierref="${ref}"><title>${title}</title></item>`;

/** Page with script, event handler, javascript: link, iframe, `../` references and SVG file. */
export function evilHtml(): Uint8Array {
  return zipOf({
    'imsmanifest.xml': manifest({
      org: simpleOrg(li(1, 'r1', 'Evil page')),
      resources: '<resource identifier="r1" type="webcontent" href="pages/evil.html"><file href="pages/evil.html"/></resource>',
    }),
    'pages/evil.html': `<html><body><h1>Evil page</h1><p>safe text</p>
<script>alert(1)</script><img src="x" onerror="alert(2)">
<a href="javascript:alert(3)">js link</a><a href="JaVaScRiPt:alert(4)">js link 2</a>
<iframe src="https://evil.example/frame"></iframe>
<img src="../../../etc/passwd.png"><img src="/etc/passwd.png"><img src="data:image/png;base64,AAAA">
<img src="art.svg"><a href="run.js">js file</a>
<div data-type="raw-html" data-html="${Buffer.from(encodeURIComponent('<img src=x onerror=alert(5)>')).toString('base64')}"></div>
</body></html>`,
    'pages/art.svg': '<svg onload="alert(6)"></svg>',
    'pages/run.js': 'alert(7)',
  });
}

export function evilWeblink(): Uint8Array {
  return zipOf({
    'imsmanifest.xml': manifest({
      org: simpleOrg(li(1, 'w1', 'Bad link') + li(2, 'w2', 'Good link') + li(3, 'w3', 'LTI js')),
      resources: `<resource identifier="w1" type="imswl_xmlv1p1"><file href="w1.xml"/></resource>
<resource identifier="w2" type="imswl_xmlv1p1"><file href="w2.xml"/></resource>
<resource identifier="w3" type="imsbasiclti_xmlv1p0"><file href="w3.xml"/></resource>`,
    }),
    'w1.xml': '<webLink><title>x</title><url href="javascript:alert(1)"/></webLink>',
    'w2.xml': '<webLink><title>x</title><url href="https://good.example/"/></webLink>',
    'w3.xml': '<x xmlns:blti="b"><blti:launch_url>data:text/html,boom</blti:launch_url></x>',
  });
}

/** DOCTYPE with an entity in a link file (skipped) and in the manifest (rejected). */
export function doctypeInLink(): Uint8Array {
  return zipOf({
    'imsmanifest.xml': manifest({
      org: simpleOrg(li(1, 'w1', 'Entity link') + li(2, 'p', 'Fine page')),
      resources: `<resource identifier="w1" type="imswl_xmlv1p1"><file href="w1.xml"/></resource>
<resource identifier="p" type="webcontent" href="p.html"><file href="p.html"/></resource>`,
    }),
    'w1.xml': '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY a "https://x.example/"><!ENTITY b "&a;&a;&a;">]><webLink><title>x</title><url href="&b;"/></webLink>',
    'p.html': '<p>ok</p>',
  });
}

export function doctypeInManifest(): Uint8Array {
  return zipOf({
    'imsmanifest.xml': `<?xml version="1.0"?><!DOCTYPE manifest [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><manifest><metadata><schema>IMS Common Cartridge</schema></metadata><organizations><organization><item><title>&xxe;</title></item></organization></organizations><resources/></manifest>`,
  });
}

export function zipSlip(): Uint8Array {
  return zipOf({
    'imsmanifest.xml': manifest({ org: simpleOrg(''), resources: '' }),
    '../evil.html': '<script>alert(1)</script>',
  });
}

export function notACartridge(): Uint8Array {
  return zipOf({ 'imsmanifest.xml': '<manifest><metadata><schema>Something else</schema></metadata></manifest>' });
}
