import { describe, expect, it } from 'vitest';
import { postsWithTag, tagsForFilter, tagsForPost } from './blogTags';

const tag = (slug: string, lang?: string | null) => ({ id: slug, slug, lang });
const post = (id: string, ...slugs: string[]) => ({ id, blog_post_tags: slugs.map((slug) => ({ blog_tags: { slug } })) });
const slugs = (tags: { slug: string }[]) => tags.map((t) => t.slug);

describe('blog tags per language', () => {
  const tags = [tag('all', null), tag('old'), tag('sv', 'sv'), tag('en', 'en'), tag('unused', 'en')];

  it('the filter has the used tags of the language and of all languages', () => {
    const posts = [post('1', 'all', 'sv'), post('2', 'old', 'en')];
    expect(slugs(tagsForFilter(tags, posts, ['en'], null))).toEqual(['all', 'old', 'en']);
    expect(slugs(tagsForFilter(tags, posts, ['sv'], null))).toEqual(['all', 'old', 'sv']);
    expect(tagsForFilter(tags, [], ['sv', undefined], null)).toEqual([]);
  });

  it('a list in another language also has the tags of that language', () => {
    expect(slugs(tagsForFilter(tags, [post('1', 'sv')], ['fi', 'sv'], null))).toEqual(['sv']);
  });

  it('the chosen tag is always in the filter', () => {
    expect(slugs(tagsForFilter(tags, [post('1', 'all')], ['en'], 'sv'))).toEqual(['all', 'sv']);
  });

  it('a tag without posts in the list gives the posts in other languages', () => {
    const a = post('a', 'all');
    const b = post('b', 'all', 'sv');
    expect(postsWithTag([a], [a, b], 'all')).toEqual([a]);
    expect(postsWithTag([a], [a, b], 'sv')).toEqual([b]);
  });

  it('a post is offered its own and all languages, and keeps what is chosen', () => {
    expect(slugs(tagsForPost(tags, 'sv', []))).toEqual(['all', 'old', 'sv']);
    expect(slugs(tagsForPost(tags, 'sv', ['en']))).toEqual(['all', 'old', 'sv', 'en']);
  });
});
