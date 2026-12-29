/**
 * discord-assign-module-role
 * Assigns the module role for a given module to a logged-in user.
 * Removes the previous module role for the course (if it exists).
 *
 * Called from the client (AppLesson.tsx) fire-and-forget when a module is opened.
 * verify_jwt: true (default — requires a valid user session).
 * Requires enrollment in the course (or admin/the course's instructor) and that the module belongs to the course.
 * The logic is in handler.ts (testable).
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { handleAssignModuleRole } from './handler.ts';

serve(handleAssignModuleRole);
