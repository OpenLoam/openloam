import { useState } from 'react';
import type { Course } from '@/components/admin/types';
import { Button } from '@/components/ui/button';
import { Plus, Loader2, MessageSquare, RefreshCw, CheckCircle2, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { siteConfig } from '@/config/site';
import { functionErrorText } from '@/lib/functionError';
import { useTranslation } from 'react-i18next';

// ─── CourseDiscordSection ─────────────────────────────────────────────────────
// Create/sync is allowed for admin and the course's instructors (edge functions check).
// "Clear link" (×) writes the id columns directly and is admin-only: `canClear`.
export function CourseDiscordSection({ course, canClear = false }: { course: Course; canClear?: boolean }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const courseAny = course as Course & {
    discord_category_id?: string | null;
    discord_structure_created_at?: string | null;
  };

  const hasStructure = !!courseAny.discord_category_id;

  const callFunction = async (fnName: string, setter: (v: boolean) => void) => {
    setter(true);
    setStatusMsg('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setStatusMsg(t('common.notSignedIn')); setter(false); return; }
      const res = await fetch(
        `${siteConfig.supabase.url}/functions/v1/${fnName}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
            apikey: siteConfig.supabase.anonKey,
          },
          body: JSON.stringify({ courseId: course.id }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = functionErrorText(t, body, { detail: true }) ?? body.error ?? body.message ?? body.msg ?? JSON.stringify(body);
        setStatusMsg(t('common.errorStatus', { status: res.status, msg }));
      } else {
        const count = body.created?.length ?? 0;
        setStatusMsg(fnName === 'discord-create-structure'
          ? t('discord.created')
          : t('discord.synced', { count }));
        queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
      }
    } catch (e) {
      setStatusMsg(t('common.errorMsg', { msg: String(e) }));
    } finally {
      setter(false);
    }
  };

  return (
    <div className="mt-6 mb-2">
      <div className="flex items-center justify-between mb-3">
        <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5" />
          {t('discord.title')}
        </h4>
        <div className="flex items-center gap-2">
          {!hasStructure ? (
            <Button
              variant="outline"
              size="sm"
              disabled={creating}
              onClick={() => callFunction('discord-create-structure', setCreating)}
            >
              {creating
                ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                : <Plus className="w-3.5 h-3.5 mr-1.5" />}
              {t('discord.create')}
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={syncing}
                onClick={() => callFunction('discord-sync-structure', setSyncing)}
              >
                {syncing
                  ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  : <RefreshCw className="w-3.5 h-3.5 mr-1.5" />}
                {t('discord.sync')}
              </Button>
              {canClear && (
              <Button
                aria-label={t('discord.clear')} title={t('discord.clear')}
                variant="ghost"
                size="sm"
                disabled={clearing}
                className="text-muted-foreground hover:text-destructive"
                onClick={async () => {
                  if (!confirm(t('discord.confirmClear'))) return;
                  setClearing(true);
                  setStatusMsg('');
                  try {
                    // Reset the discord IDs directly via the supabase client (admin has service permissions)
                    await supabase.from('courses').update({ discord_category_id: null, discord_structure_created_at: null }).eq('id', course.id);
                    const { data: mods } = await supabase.from('modules').select('id').eq('course_id', course.id);
                    if (mods?.length) {
                      await supabase.from('modules').update({ discord_forum_channel_id: null, discord_role_id: null, discord_role_name: null }).in('id', mods.map(m => m.id));
                      const { data: lessons } = await supabase.from('lessons').select('id').in('module_id', mods.map(m => m.id));
                      if (lessons?.length) await supabase.from('lessons').update({ discord_thread_id: null }).in('id', lessons.map(l => l.id));
                    }
                    setStatusMsg(t('discord.cleared'));
                    queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
                  } catch (e) {
                    setStatusMsg(t('common.errorMsg', { msg: String(e) }));
                  } finally {
                    setClearing(false);
                  }
                }}
              >
                {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
              </Button>
              )}
            </>
          )}
        </div>
      </div>
      <div className="text-xs text-muted-foreground">
        {hasStructure ? (
          <span className="text-success flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {t('discord.activeCategory')} <span className="font-mono">{courseAny.discord_category_id}</span>
          </span>
        ) : (
          <span>{t('discord.none')}</span>
        )}
      </div>
      {/* Instructors cannot turn on discord_thread_enabled (admin-only); canClear = admin. */}
      {!canClear && (
        <p className="mt-1 text-xs text-muted-foreground">{t('discord.threadsNeedAdmin')}</p>
      )}
      {statusMsg && (
        <p className={`mt-2 text-xs font-medium ${statusMsg.startsWith(t('common.error')) ? 'text-destructive' : 'text-success'}`}>
          {statusMsg}
        </p>
      )}
    </div>
  );
}
