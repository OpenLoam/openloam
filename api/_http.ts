// The request and response that Vercel gives a function in /api: Node's own, with a few helpers. Only what is used
// here is described, so that the types need no package.
import type { IncomingMessage, ServerResponse } from 'node:http';

export type VercelRequest = IncomingMessage & {
  query: Partial<Record<string, string | string[]>>;
  /** Parsed JSON, whatever the caller sent. */
  body: unknown;
};

export type VercelResponse = ServerResponse & {
  status(code: number): VercelResponse;
  json(body: unknown): VercelResponse;
  send(body: unknown): VercelResponse;
  redirect(url: string): VercelResponse;
};
