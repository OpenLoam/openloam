/**
 * claim-campaign-freebie
 * Saves a lead for an active campaign and sends the freebie (pdf or free course) by mail.
 * Public: called with the anon key from the campaign page. No key check in the code (the anon key is public).
 * The logic is in handler.ts (testable).
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { handleClaimFreebie } from './handler.ts';

serve(handleClaimFreebie);
