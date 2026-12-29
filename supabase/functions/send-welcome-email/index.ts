/**
 * send-welcome-email: the welcome mail after signing up for a free course. Called by the course page with the
 * participant's session. The logic is in handler.ts (testable).
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { handleWelcomeEmail } from './handler.ts';

serve(handleWelcomeEmail);
