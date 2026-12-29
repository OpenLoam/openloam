import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.168.0/testing/asserts.ts';
import { buildAdminDiscordEmbed, createDiscordForumChannel, createDiscordForumThread, updateDiscordForumConfig } from './discord.ts';
import { adminMailLang, EMAIL_TEXT } from './emailI18n.ts';

type Call = { method: string; path: string; body: Record<string, unknown> };
/** Answers GET of the channel with `channel`, and everything else with what was sent. */
async function withDiscord<T>(channel: Record<string, unknown>, run: () => Promise<T>): Promise<{ result: T; calls: Call[] }> {
  const calls: Call[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init: RequestInit) => {
    const call = { method: init.method ?? 'GET', path: String(url).split('/api/v10')[1], body: JSON.parse(String(init.body ?? '{}')) };
    calls.push(call);
    const tags = (call.body.available_tags as { name: string }[] | undefined)?.map((t, i) => ({ id: `tag${i}`, ...t }));
    const data = call.path.endsWith('/roles') ? [] : call.method === 'GET' ? channel : { ...channel, id: 'c1', ...(tags ? { available_tags: tags } : {}) };
    return Promise.resolve(new Response(JSON.stringify(data)));
  }) as typeof fetch;
  try {
    return { result: await run(), calls };
  } finally {
    globalThis.fetch = real;
  }
}
const names = (c: Call) => (c.body.available_tags as { name: string }[] | undefined)?.map((t) => t.name);

Deno.test('a new forum has its texts in the language of the course, and the lesson tag is found whatever its name', async () => {
  for (const language of Object.keys(EMAIL_TEXT)) {
    const { result, calls } = await withDiscord({}, () => createDiscordForumChannel('g', 'x', 'p', [], language));
    const t = EMAIL_TEXT[language].discord;
    const post = calls.find((c) => c.method === 'POST')!;
    assertEquals([post.body.topic, names(post)], [t.forumTopic, [t.tagLesson, t.tagQuestion, t.tagInsight, t.tagHelp]]);
    assertEquals(result, { channelId: 'c1', lessonTagId: 'tag0' });
    for (const name of names(post)!) assert(name.length <= 20, `${language}: Discord allows 20 characters in a tag: ${name}`);
  }
});

Deno.test('a sync never touches the tags of a forum that has a lesson tag, also in another language', async () => {
  const tags = [{ id: 'q', name: 'Fråga', moderated: false, emoji_name: '🙋' }, { id: 'l', name: 'Lektion', moderated: true, emoji_name: '📖' }];
  const { result, calls } = await withDiscord({ available_tags: tags }, () => updateDiscordForumConfig('c1', 'en'));
  assertEquals(result, { ok: true, lessonTagId: 'l' });
  const patch = calls.find((c) => c.method === 'PATCH')!;
  assertEquals('available_tags' in patch.body, false);
  assertEquals(patch.body.topic, EMAIL_TEXT.en.discord.forumTopic);
});

Deno.test('a forum without tags gets them all, and one with only others gets the lesson tag beside them', async () => {
  const none = await withDiscord({ available_tags: [] }, () => updateDiscordForumConfig('c1', 'en'));
  assertEquals([names(none.calls[1])?.length, none.result.lessonTagId], [4, 'tag0']);
  const own = await withDiscord({ available_tags: [{ id: 'o', name: 'Own', moderated: false }] }, () => updateDiscordForumConfig('c1', 'en'));
  assertEquals(names(own.calls[1]), ['Lesson', 'Own']);
  assertEquals((own.calls[1].body.available_tags as { id?: string }[])[1].id, 'o');
});

Deno.test('the first message of a thread, and an unknown language gives English', async () => {
  const { calls } = await withDiscord({}, () => createDiscordForumThread('c1', 'Soil {{name}}', 'xx', ['l']));
  assertStringIncludes((calls[0].body.message as { content: string }).content, 'Discuss **Soil {{name}}** here.');
  assertEquals(calls[0].body.applied_tags, ['l']);
});

Deno.test('notices to the admin say who and what', () => {
  const t = EMAIL_TEXT[adminMailLang()].discord;
  const p = { user_name: 'Kim', course_name: 'Soil', service_name: 'Talk', event_title: 'Meet', lesson_title: 'One', post_title: 'Post', rating: '2', amount_cents: '9500', currency: 'eur', event_date: '2026-12-01', message_count: '3', channel_url: 'https://d.test' };
  const of = (type: string) => buildAdminDiscordEmbed(type, p);
  assertEquals(of('new_enrollment').title, `🎉 ${t.newEnrollment}`);
  for (const [type, parts] of Object.entries({
    new_user: ['**Kim**'.slice(2, 5)], new_enrollment: ['Kim', '**Soil**', ' (95 EUR)'], new_review: ['**Soil**', '⭐⭐'], new_reflection: ['**One**'],
    new_booking: ['**Talk**'], new_event_signup: ['**Meet**', ' (2026-12-01)'], new_discord_comment: ['**Post**', '3', '](https://d.test)'], new_service_purchase: ['**Talk**', ' (95 EUR)'],
  })) {
    for (const part of parts) assertStringIncludes(of(type).description, part);
    assert(!of(type).description.includes('{{'), type);
  }
});
