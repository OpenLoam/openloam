// admin-notify – sends admin mail and/or Discord notifications for internal events.
// The browser may only choose a fixed event type; other types require service role.
// The logic is in handler.ts (testable).
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { handleAdminNotify } from './handler.ts';

serve(handleAdminNotify);
