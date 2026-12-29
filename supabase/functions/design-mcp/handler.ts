/**
 * design-mcp: the design tools at their original address. Kept for the keys made before the shared
 * server (site-mcp); it answers `design_…` keys only and offers nothing but the design.
 *
 * Signs in with a personal key as bearer, checked in the database on every call. Protocol: _shared/mcpServer.ts.
 */
import { callDesignTool, DESIGN_INSTRUCTIONS, type DesignDeps, type DesignLevel, designTools } from '../_shared/designTools.ts';
import { serveMcp } from '../_shared/mcpServer.ts';

export interface Deps extends DesignDeps {
  /** Whether the key (as SHA-256, hex) is valid; 'read' = valid, but an admin has lowered it to reading. */
  validKey(hash: string): Promise<boolean | 'read'>;
}

export const handleMcp = (req: Request, deps: Deps): Promise<Response> =>
  serveMcp<DesignLevel>(req, {
    log: 'design-mcp',
    info: { name: 'site-design', title: 'Site design', version: '1.0.0' },
    authorization: /^Bearer (design_[0-9a-f]{64})$/i,
    authenticate: async (hash) => {
      const valid = await deps.validKey(hash);
      return valid === 'read' ? 'read' : valid ? 'draft' : null;
    },
    instructions: () => DESIGN_INSTRUCTIONS,
    tools: designTools,
    call: (name, args, _level, hash) => callDesignTool(name, args, hash, deps),
  });
