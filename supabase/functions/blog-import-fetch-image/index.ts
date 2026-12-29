/**
 * blog-import-fetch-image
 * Fetches images from an old WordPress site for the blog import, with SSRF protection
 * (logic.ts). Admin only (requireAdmin). Opt-in with the secret BLOG_IMAGE_FETCH=on.
 * verify_jwt is on (default): the gateway checks the JWT and the function
 * also checks admin itself.
 */
import { requireAdmin } from '../_shared/authz.ts';
import { createHandler } from './handler.ts';

Deno.serve(
  createHandler({
    requireAdmin,
    fetch: (input, init) => fetch(input, init),
    resolveDns: (host, type) => Deno.resolveDns(host, type),
    env: (name) => Deno.env.get(name),
  }),
);
