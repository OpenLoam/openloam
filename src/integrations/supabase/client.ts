import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';
import { siteConfig } from '@/config/site';

const SUPABASE_URL = siteConfig.supabase.url;
const SUPABASE_ANON_KEY = siteConfig.supabase.anonKey;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY environment variables.');
}

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: localStorage,
    persistSession: true,
    autoRefreshToken: true,
  }
});