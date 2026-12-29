import { assertEquals } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import {
  applyPlaceholders, cohortLabel, cohortStartLabel, firstNameOf, PLACEHOLDER_KEYS, placeholdersIn,
} from './emailPlaceholders.ts';

Deno.test('replaces known placeholders, also with spaces inside the braces', () => {
  assertEquals(
    applyPlaceholders('Hej {{first_name}} och {{ name }}!', { first_name: 'Anna', name: 'Anna Berg' }, 'html'),
    'Hej Anna och Anna Berg!',
  );
});

Deno.test('escapes values in html but not in the subject line', () => {
  const values = { name: '<b>"Tom" & Co</b>' };
  assertEquals(applyPlaceholders('{{name}}', values, 'html'), '&lt;b&gt;&quot;Tom&quot; &amp; Co&lt;/b&gt;');
  assertEquals(applyPlaceholders('{{name}}', values, 'text'), '<b>"Tom" & Co</b>');
});

Deno.test('line breaks in a value never reach the subject line', () => {
  assertEquals(applyPlaceholders('Hej {{name}}', { name: 'A\r\nBcc: x@y.z' }, 'text'), 'Hej A Bcc: x@y.z');
});

Deno.test('unknown placeholders are left untouched, missing values become empty', () => {
  assertEquals(applyPlaceholders('{{foo}} [{{cohort_name}}] [{{course_url}}]', { course_url: null }, 'html'), '{{foo}} [] []');
});

Deno.test('is a single pass: a value that looks like a placeholder is not replaced again', () => {
  assertEquals(applyPlaceholders('{{name}}', { name: '{{site_name}}', site_name: 'Hacked' }, 'html'), '{{site_name}}');
});

Deno.test('does not evaluate anything, only the fixed list matches', () => {
  const text = '{{constructor}} {{ __proto__ }} {{name.length}} ${name} {{name | upper}}';
  assertEquals(applyPlaceholders(text, { name: 'x' }, 'html'), text);
});

Deno.test('text without placeholders is returned unchanged', () => {
  const html = '<p>Hej {världen} {inte}</p>';
  assertEquals(applyPlaceholders(html, { name: 'x' }, 'html'), html);
});

Deno.test('placeholdersIn finds only the known ones, once each', () => {
  assertEquals(placeholdersIn('{{name}} {{name}} {{ site_name }} {{nope}}').sort(), ['name', 'site_name']);
  assertEquals(placeholdersIn('plain'), []);
});

Deno.test('every key in the list can be replaced', () => {
  for (const key of PLACEHOLDER_KEYS) {
    assertEquals(applyPlaceholders(`{{${key}}}`, { [key]: 'v' }, 'html'), 'v');
  }
});

Deno.test('firstNameOf', () => {
  assertEquals(firstNameOf('  Anna Maria Berg '), 'Anna');
  assertEquals(firstNameOf(null), '');
  assertEquals(firstNameOf(''), '');
});

Deno.test('cohortLabel: name, self-paced label, none', () => {
  assertEquals(cohortLabel({ name: ' Höst 2026 ', self_paced: false }, 'sv'), 'Höst 2026');
  assertEquals(cohortLabel({ name: '', self_paced: true }, 'sv'), 'Självstudier');
  assertEquals(cohortLabel({ name: null, self_paced: true }, 'en'), 'Self-paced');
  assertEquals(cohortLabel({ name: '', self_paced: false }, 'sv'), '');
  assertEquals(cohortLabel(null, 'sv'), '');
});

Deno.test('cohortStartLabel: dated, self-paced (null start) and missing', () => {
  assertEquals(cohortStartLabel({ start_date: '2027-01-12', self_paced: false }, 'sv'), '12 januari 2027');
  assertEquals(cohortStartLabel({ start_date: '2027-01-12', self_paced: false }, 'en'), '12 January 2027');
  assertEquals(cohortStartLabel({ start_date: null, self_paced: true }, 'sv'), '');
  assertEquals(cohortStartLabel({ start_date: '2027-01-12', self_paced: true }, 'sv'), '');
  assertEquals(cohortStartLabel({ start_date: 'inte ett datum', self_paced: false }, 'sv'), '');
  assertEquals(cohortStartLabel(null, 'sv'), '');
});

Deno.test('course_page_url is a known placeholder and is escaped like the other URL values', () => {
  assertEquals(placeholdersIn('{{course_page_url}} {{course_url}}'), ['course_page_url', 'course_url']);
  assertEquals(
    applyPlaceholders('<a href="{{course_page_url}}">x</a>', { course_page_url: 'https://s.test/kurser/a"b&c' }, 'html'),
    '<a href="https://s.test/kurser/a&quot;b&amp;c">x</a>',
  );
});
