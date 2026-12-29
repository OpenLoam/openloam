/**
 * discord-check
 * Tells an admin what is wrong with the Discord setup: token, server, the bot's permissions,
 * the role order and OAuth. Only reads from Discord and the database, writes nothing.
 * verify_jwt is on (default): the gateway checks the JWT and the function also checks admin itself.
 * The logic is in handler.ts (testable).
 */
import { handleDiscordCheck } from './handler.ts';

Deno.serve(handleDiscordCheck);
