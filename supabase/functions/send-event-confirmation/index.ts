/**
 * send-event-confirmation: the confirmation after signing up for a free event, and the notice to the admin. Called
 * by the community page with the participant's session. Paid events are confirmed by stripe-webhook.
 * The logic is in handler.ts (testable).
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { handleEventConfirmation } from './handler.ts';

serve(handleEventConfirmation);
