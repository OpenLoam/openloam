// Expand/contract rule for migrations (see docs/releasing.md, "Upgrading and rolling back").
// Columns and tables are only dropped in a migration that carries the marker
// `-- contract: <reason>`, so that a release never drops anything the previous release needs.

/** Migrations with a timestamp above this value are checked; older ones are exempt. */
export const CONTRACT_CHECK_AFTER = '20261207100000';

const MARKER = /^[ \t]*--[ \t]*contract:[ \t]*\S/m;

function stripComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
}

/** True if the SQL drops a column or table (comments do not count). */
export function hasDestructiveDrop(sql: string): boolean {
  return /\bDROP\s+(COLUMN|TABLE)\b/i.test(stripComments(sql));
}

/** True if the file has a `-- contract: <reason>` line. */
export function hasContractMarker(sql: string): boolean {
  return MARKER.test(sql);
}

/** Returns true when the migration breaks the rule. */
export function violatesContractRule(sql: string): boolean {
  return hasDestructiveDrop(sql) && !hasContractMarker(sql);
}
