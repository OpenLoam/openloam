import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COURSE_COLUMNS, COURSE_SEPARATE_COLUMN, EVENT_COLUMNS, HIDDEN_LINK_COLUMNS, SERVICE_COLUMNS, SERVICE_COMPUTED_COLUMN } from './publicColumns';

const root = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');
const lists = { events: EVENT_COLUMNS, services: SERVICE_COLUMNS, courses: COURSE_COLUMNS } as const;
const tables = Object.keys(lists) as (keyof typeof lists)[];

/** The table's columns in the generated types; computed fields (functions, listed last) are left out. */
function columnsInTypes(table: string): string[] {
  const block = read('src/integrations/supabase/types.ts').split(`\n      ${table}: {\n`)[1];
  const insert = block.split('Insert: {')[1].split('}')[0];
  return [...insert.matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1]);
}

describe('the columns the browser reads', () => {
  it.each(tables)('%s: every column is either read or a hidden link', (table) => {
    const chosen = lists[table].split(', ');
    const computed = table === 'services' ? [SERVICE_COMPUTED_COLUMN] : table === 'courses' ? [COURSE_SEPARATE_COLUMN] : [];
    expect([...chosen, ...computed, ...HIDDEN_LINK_COLUMNS[table]].sort()).toEqual(columnsInTypes(table).sort());
  });

  it('a column added after the links were hidden is also granted', () => {
    const missing: string[] = [];
    for (const file of readdirSync(resolve(root, 'supabase/migrations')).filter((f) => f > '20261225120100')) {
      const sql = read(`supabase/migrations/${file}`);
      for (const [, table, rest] of sql.matchAll(/ALTER TABLE (?:ONLY )?(?:public\.)?"?(events|services|courses)"?([^;]*);/gi)) {
        for (const [, column] of rest.matchAll(/ADD COLUMN (?:IF NOT EXISTS )?"?(\w+)/gi)) {
          const grant = new RegExp(`GRANT SELECT\\s*\\([^)]*\\b${column}\\b[^)]*\\)\\s*ON\\s+(?:public\\.)?${table}\\b`, 'i');
          if (!grant.test(sql)) missing.push(`${file}: ${table}.${column}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('nothing reads these tables with select=* (error 42501)', () => {
    const hits: string[] = [];
    const visit = (dir: string) => {
      for (const entry of readdirSync(resolve(root, dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) visit(path);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)
          && /from\('(events|services|courses)'\)\s*\.select\(\s*['"`]\s*\*/.test(read(path))) hits.push(path);
      }
    };
    visit('src');
    visit('api');
    expect(hits).toEqual([]);
  });
});
