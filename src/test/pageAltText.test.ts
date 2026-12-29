import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BLOCK_DEFS, type BlockDef } from '@/lib/blocks/defs';

/**
 * The editor (`checks` in defs.ts) and the database (trigger function `pages_enforce_publishable`) both
 * refuse publishing an image without alt text. A new block with images must be added in both.
 */
const DIR = join(__dirname, '../../supabase/migrations');
/** Blocks whose image is decorative: no alt field, nothing to check. */
const DECORATIVE = ['hero'];

const hasImage = (def: BlockDef) =>
  def.fields.some((f) => f.kind === 'image')
  || [def.schema, ...Object.values(def.items ?? {})].some((schema) => 'image' in schema.shape || 'alt' in schema.shape);

/** The function's body in the last migration that defines it, without comments. */
function functionBody(): string {
  const bodies = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().flatMap((f) =>
    [...readFileSync(join(DIR, f), 'utf8').matchAll(/FUNCTION public\.pages_enforce_publishable\(\)\s+RETURNS trigger[\s\S]*?AS \$\$([\s\S]*?)\$\$;/g)].map((m) => m[1]));
  return bodies.at(-1)!.replace(/--.*$/gm, '');
}

describe('alt text on published pages', () => {
  const withImages = Object.values(BLOCK_DEFS).filter(hasImage).map((d) => d.type);

  it('finds the blocks with images', () => {
    expect(withImages).toEqual(expect.arrayContaining(['hero', 'imageText', 'imageBanner', 'gallery', 'quotes']));
  });

  it.each(withImages.filter((t) => !DECORATIVE.includes(t)))('the database checks %s (else: a new migration, and supabase/tests/pages_alt_text.sql)', (type) => {
    expect(functionBody()).toContain(`'${type}'`);
  });
});
