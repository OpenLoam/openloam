// Deno test: deno test --allow-env supabase/functions/admin-notify/
import { assert, assertEquals, assertFalse, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  buildNotification,
  cleanServicePayload,
  isFresh,
  isPublicType,
  isServiceType,
  isUuid,
  RateLimiter,
  timingSafeEqual,
} from './notifications.ts';

const EVIL = '<img src=x onerror=alert(1)>"\'&';

Deno.test('mail HTML escapes all interpolated fields, the subject line is left as plain text', () => {
  const { subject, html } = buildNotification('new_review', {
    course_name: EVIL, display_name: EVIL, rating: '5', review_text: EVIL,
  }, 'sajt.test');
  assertFalse(html.includes('<img'), 'rå HTML får inte nå mejlet');
  assertStringIncludes(html, '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;');
  assertStringIncludes(subject, '<img src=x'); // plain text, not escaped
});

Deno.test('all types escape their fields', () => {
  const p: Record<string, string> = {};
  for (const k of [
    'name', 'email', 'course_name', 'course_id', 'user_email', 'coupon_code', 'purchase_type', 'amount',
    'display_name', 'review_text', 'lesson_title', 'user_name', 'service_name', 'message', 'event_title',
    'event_date', 'post_title', 'message_count',
  ]) p[k] = EVIL;
  for (const t of [
    'new_user', 'new_enrollment', 'new_review', 'new_reflection', 'new_booking', 'new_event_signup', 'new_discord_comment',
  ] as const) {
    const { html } = buildNotification(t, p, '<b>dom</b>');
    assertFalse(html.includes('<img'), t);
    assertFalse(html.includes('<b>dom'), t);
  }
});

Deno.test('Discord link only for https, and escaped', () => {
  const bad = buildNotification('new_discord_comment', { post_title: 'x', channel_url: 'javascript:alert(1)' }, 's');
  assertFalse(bad.html.includes('javascript:'));
  const ok = buildNotification('new_discord_comment', { post_title: 'x', channel_url: 'https://discord.com/a?b=1&c="2"' }, 's');
  assertStringIncludes(ok.html, 'href="https://discord.com/a?b=1&amp;c=&quot;2&quot;"');
});

Deno.test('the mailto link cannot break out of the attribute', () => {
  const { html } = buildNotification('new_booking', { email: 'a@b.test" onclick="x', name: 'A', service_name: 'S' }, 's');
  assertFalse(html.includes('" onclick'));
  assertStringIncludes(html, 'mailto:a@b.test');
});

Deno.test('an invalid currency does not crash the template', () => {
  const { html } = buildNotification('new_enrollment', { amount_cents: '1000', currency: 'xx!', course_name: 'K' }, 's');
  assertStringIncludes(html, '10 XX!');
});

Deno.test('type split: the browser only gets the public types', () => {
  assert(isPublicType('new_user'));
  assert(isPublicType('new_review'));
  assert(isPublicType('new_booking'));
  for (const t of ['new_enrollment', 'new_reflection', 'new_event_signup', 'new_discord_comment']) {
    assertFalse(isPublicType(t), t);
    assert(isServiceType(t), t);
  }
  assertFalse(isServiceType('new_user'));
  assertFalse(isPublicType('__proto__'));
  assertFalse(isServiceType(undefined));
});

Deno.test('cleanServicePayload keeps only strings/numbers and truncates the length', () => {
  const p = cleanServicePayload({ a: 'x', n: 5, o: { y: 1 }, arr: [1], nil: null, long: 'z'.repeat(5000) });
  assertEquals(Object.keys(p).sort(), ['a', 'long', 'n']);
  assertEquals(p.n, '5');
  assertEquals(p.long.length, 2000);
  assertEquals(cleanServicePayload(null), {});
  assertEquals(cleanServicePayload([1, 2]), {});
});

Deno.test('isFresh: within the window, not old, not far ahead, not broken', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  assert(isFresh('2026-12-09T11:50:00Z', now));
  assertFalse(isFresh('2026-12-09T11:40:00Z', now));
  assertFalse(isFresh('2026-12-09T12:05:00Z', now));
  assertFalse(isFresh('nej', now));
  assertFalse(isFresh(undefined, now));
});

Deno.test('isUuid', () => {
  assert(isUuid('a0000000-0000-4000-8000-000000000001'));
  assertFalse(isUuid('a0000000-0000-4000-8000-000000000001&is_admin=eq.true'));
  assertFalse(isUuid(42));
});

Deno.test('timingSafeEqual', () => {
  assert(timingSafeEqual('service', 'service'));
  assertFalse(timingSafeEqual('service', 'servic'));
  assertFalse(timingSafeEqual('service', 'servicf'));
  assertFalse(timingSafeEqual('', 'x'));
});

Deno.test('RateLimiter: max per window, lets through again after the window', () => {
  const rl = new RateLimiter(2, 1000);
  assert(rl.take('k', 0));
  assert(rl.take('k', 10));
  assertFalse(rl.take('k', 20));
  assert(rl.take('annan', 20));
  assert(rl.take('k', 1001));
});
