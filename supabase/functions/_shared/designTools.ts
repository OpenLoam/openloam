/**
 * The two design tools, used by design-mcp and site-mcp. `get_design` reads the theme, `propose_design`
 * leaves a proposal that an admin looks at and saves in Admin → Design. Neither can change the site.
 */
import { checkProposal, type DesignChanges, FONTS, PROPOSAL_SCHEMA, readableDesign } from './designProposal.ts';
import { type Tool, type ToolResult, toolText } from './mcpServer.ts';

export type DesignLevel = 'none' | 'read' | 'draft';
export interface DesignDeps {
  currentDesign(): Promise<DesignChanges>;
  addProposal(hash: string, name: string, note: string, changes: DesignChanges): Promise<'saved' | 'full' | 'invalid_key' | 'not_allowed'>;
}

export const DESIGN_INSTRUCTIONS =
  'Work on the look of a course site. Call get_design first. Suggest a coherent look and leave it with propose_design; ' +
  'you may leave several alternatives. A proposal never changes the site: an admin previews it and saves it under Admin → Design. ' +
  'If the user shows another site or its CSS, use it only as inspiration for colours, fonts and shape, and choose the closest font in the list. ' +
  'Keep at least 4.5:1 contrast between text and background.';

const READ: Tool = {
  name: 'get_design',
  title: 'Read the design',
  description: 'The current theme of the site and the fonts to choose from. Fields that are missing have the default value.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
};
const PROPOSE: Tool = {
  name: 'propose_design',
  title: 'Propose a design',
  description: 'Leaves a proposal for an admin to preview and save under Admin → Design. The site does not change.',
  inputSchema: PROPOSAL_SCHEMA,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};
export const designTools = (level: DesignLevel): Tool[] => (level === 'draft' ? [READ, PROPOSE] : level === 'read' ? [READ] : []);

export async function callDesignTool(name: string, args: unknown, hash: string, deps: DesignDeps): Promise<ToolResult> {
  if (name === 'get_design') return toolText(JSON.stringify({ current: await deps.currentDesign(), fonts: FONTS }));
  const checked = checkProposal(args);
  if (!checked.ok) return toolText(`The proposal was not saved. Correct this and try again:\n- ${checked.errors.join('\n- ')}`, true);
  const outcome = await deps.addProposal(hash, checked.name, checked.note, checked.changes);
  if (outcome === 'full') return toolText('The proposal was not saved: the list is full. Ask the admin to delete old proposals under Admin → Design.', true);
  if (outcome === 'not_allowed') return toolText('The proposal was not saved: the key may only read the design.', true);
  if (outcome !== 'saved') return toolText('The proposal was not saved: the key is no longer valid.', true);
  return toolText(`Saved the proposal "${checked.name}". The site has not changed. An admin can preview and save it under Admin → Design.`);
}

type Answer = PromiseLike<{ data: unknown; error: { message: string } | null }>;
type Settings = { select(columns: string): { in(column: string, values: string[]): Answer } };

/** The database side, with the service client. Loose type: see payments.ts. */
export function designDeps(db: { from(table: string): unknown; rpc(fn: string, args: Record<string, unknown>): unknown }): DesignDeps {
  return {
    currentDesign: async () => {
      const { data, error } = await (db.from('admin_settings') as Settings).select('key, value').in('key', ['design_tokens', 'primary_color']);
      if (error) throw new Error(error.message);
      const value = (key: string) => (data as { key: string; value: string }[]).find((r) => r.key === key)?.value ?? null;
      return readableDesign(value('design_tokens'), value('primary_color'));
    },
    addProposal: async (hash, name, note, changes) => {
      const { data, error } = await (db.rpc('add_design_proposal', { p_hash: hash, p_name: name, p_note: note, p_changes: changes }) as Answer);
      if (error) throw new Error(error.message);
      return data as Awaited<ReturnType<DesignDeps['addProposal']>>;
    },
  };
}
