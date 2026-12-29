// save-reflection – saves a reflection and sends an admin notification server-side
// Requires a valid JWT (logged-in user).
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL             = Deno.env.get('SUPABASE_URL')             ?? '';
const SUPABASE_ANON_KEY        = Deno.env.get('SUPABASE_ANON_KEY')        ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    // Authenticate the user via JWT
    const authHeader = req.headers.get('Authorization') ?? '';
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) {
      console.error('save-reflection auth error:', authErr?.message);
      return json({ error: 'Unauthorized' }, 401);
    }

    const { lessonId, responseText, visibility: rawVisibility } = await req.json() as {
      lessonId: string;
      responseText: string;
      visibility: string;
    };
    // Allow only private and admin — public has been removed
    const visibility: 'private' | 'admin' = rawVisibility === 'admin' ? 'admin' : 'private';

    if (!lessonId || !responseText?.trim()) {
      return json({ error: 'lessonId och responseText krävs', code: 'bad_request' }, 400);
    }

    const trimmed = responseText.trim();

    // Check whether the reflection already exists — also fetch the existing visibility
    const { data: existing } = await userClient
      .from('reflections')
      .select('id, visibility')
      .eq('lesson_id', lessonId)
      .eq('user_id', user.id)
      .maybeSingle();

    const payload = {
      lesson_id: lessonId,
      user_id: user.id,
      response_text: trimmed,
      visibility,
    };

    // Notify every time a non-private reflection is submitted.
    // Simple and predictable — private = never, admin/public = always.
    const shouldNotify = visibility !== 'private';

    if (existing) {
      const { error } = await userClient
        .from('reflections')
        .update(payload)
        .eq('id', existing.id);
      if (error) {
        console.error('save-reflection update error:', error.message);
        return json({ error: error.message, code: 'internal_error' }, 500);
      }
    } else {
      const { error } = await userClient
        .from('reflections')
        .insert(payload);
      if (error) {
        console.error('save-reflection insert error:', error.message);
        return json({ error: error.message, code: 'internal_error' }, 500);
      }
    }

    // Send the admin notification — IMPORTANT: must be awaited, otherwise Deno terminates the function
    if (shouldNotify) {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

      const { data: lesson } = await serviceClient
        .from('lessons')
        .select('title')
        .eq('id', lessonId)
        .maybeSingle();

      try {
        const notifyRes = await fetch(`${SUPABASE_URL}/functions/v1/admin-notify`, {
          method: 'POST',
          headers: {
            // admin-notify requires service role for new_reflection
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            type: 'new_reflection',
            payload: {
              lesson_id: lessonId,
              lesson_title: lesson?.title ?? '',
              user_id: user.id,
              visibility,
            },
          }),
        });
        if (!notifyRes.ok) {
          console.error('save-reflection → admin-notify HTTP error:', await notifyRes.text());
        } else {
          console.log('save-reflection → admin-notify: skickad');
        }
      } catch (e) {
        console.error('save-reflection → admin-notify fetch error:', e);
      }
    } else {
      console.log(`save-reflection: notification skipped (shouldNotify=false, visibility=${visibility}, existingVisibility=${existing?.visibility ?? 'none'})`);
    }

    return json({ ok: true, updated: !!existing, notified: shouldNotify });
  } catch (err) {
    console.error('save-reflection error:', err);
    return json({ error: String(err), code: 'internal_error' }, 500);
  }
});
