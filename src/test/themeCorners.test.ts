import config from '../../tailwind.config';

/** Cards and covers follow Design → Theme: no corner size may have a fixed value. */
describe('corner sizes', () => {
  const sizes = config.theme.extend.borderRadius as Record<string, string>;

  it.each(['DEFAULT', 'sm', 'md', 'lg', 'xl', '2xl'])('rounded-%s follows the theme', (size) => {
    expect(sizes[size]).toContain('var(--radius)');
  });

  it('cards have exactly the corner that is chosen in the theme', () => {
    expect(sizes.xl).toBe('var(--radius)');
  });
});
