import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Navbar } from '@/components/Navbar';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { supabase } from '@/integrations/supabase/client';
import { functionErrorText, readFunctionError } from '@/lib/functionError';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check, Loader2, KeyRound, Mail, Bell, Lock, Trash2,
  AlertTriangle, Coins, Info, User, Settings, ChevronDown, ChevronUp,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isPasswordValid } from '@/lib/password';
import { useLanguage } from '@/hooks/useLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { languageName } from '@/lib/languages';
import { useTaxProfile } from '@/hooks/useTaxProfile';
import { taxApplies, taxName } from '@/lib/taxProfile';
import { useCurrencyPrefs } from '@/hooks/useCurrencyPrefs';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { defaultEmailOptIn } from '@/lib/emailCategories';
import { OwnInstructorPage } from '@/components/instructors/OwnInstructorPage';
import { TwoStepLogin } from '@/components/TwoStepLogin';
import { StatusMessage } from '@/components/StatusMessage';
import { fieldErrorProps, useErrorFocus } from '@/hooks/useErrorFocus';
import { PageTitle } from '@/components/PageTitle';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

// ── Discord logo SVG ──────────────────────────────────────────────────────────
function DiscordIcon({ className }: { className?: string }) {
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/>
    </svg>
  );
}

// ── Section card wrapper ──────────────────────────────────────────────────────
function Section({ icon, title, children, danger = false }: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <div className={`bg-card rounded-xl border p-6 card-shadow mb-5 ${danger ? 'border-destructive/30' : 'border-border'}`}>
      <div className="flex items-center gap-2 mb-5">
        <span className={danger ? 'text-destructive' : 'text-accent'}>{icon}</span>
        <h2 className="font-semibold text-foreground text-base">{title}</h2>
      </div>
      {children}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
function ProfileContent() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useTranslation('profil');
  const { language, setLanguage } = useLanguage();
  const { enabled: enabledLanguages } = useLanguages();
  const { taxProfile } = useTaxProfile();
  const { currency, showVat, setCurrency, setShowVat, saving: currencySaving } = useCurrencyPrefs();
  const siteSettings = useSiteSettings();

  // ── Account ─────────────────────────────────────────────────────────────────
  const [displayName, setDisplayName] = useState('');
  const [nameSaving, setNameSaving] = useState(false);
  const [nameSuccess, setNameSuccess] = useState(false);
  const [nameError, setNameError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwSuccess, setPwSuccess] = useState(false);
  const [pwError, setPwError] = useState('');
  // The field the error is about; null when it is about neither.
  const [pwErrorField, setPwErrorField] = useState<'new' | 'confirm' | null>(null);
  const { formRef: pwFormRef, focusFirstError: focusPwError } = useErrorFocus();

  // ── Discord ───────────────────────────────────────────────────────────────
  const [discordBusy, setDiscordBusy] = useState(false);
  const [discordSuccess, setDiscordSuccess] = useState(false);
  const [discordError, setDiscordError] = useState('');

  // ── Notifications ───────────────────────────────────────────────────────────────
  const [toggling, setToggling] = useState<string | null>(null);

  // ── Delete account ─────────────────────────────────────────────────────────
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const EMAIL_CATEGORIES = [
    { id: 'kursinfo',        label: t('cat_kursinfo_label'),        description: t('cat_kursinfo_desc'),        required: true },
    { id: 'kursaktiviteter', label: t('cat_kursaktiviteter_label'), description: t('cat_kursaktiviteter_desc') },
    { id: 'nykurser',        label: t('cat_nykurser_label'),        description: t('cat_nykurser_desc') },
    { id: 'marknadsforing',  label: t('cat_marknadsforing_label'),  description: t('cat_marknadsforing_desc') },
    { id: 'nyheter',         label: t('cat_nyheter_label'),         description: t('cat_nyheter_desc') },
  ];

  // ── Queries ───────────────────────────────────────────────────────────────
  const { data: profile } = useQuery({
    queryKey: ['profile', user?.id],
    queryFn: async () => {
      if (!user?.id) return null;
      const { data, error } = await supabase
        .from('profiles')
        .select('name, discord_user_id')
        .eq('id', user.id)
        .maybeSingle();
      if (error) console.error('[profile select] error:', error);
      return data;
    },
    enabled: !!user?.id,
  });

  useEffect(() => {
    if (profile?.name) setDisplayName(profile.name);
  }, [profile?.name]);

  const { data: prefs = [] } = useQuery({
    queryKey: ['email-prefs', user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const { data } = await supabase
        .from('email_preferences')
        .select('category, opted_in, discord_opted_in')
        .eq('user_id', user.id);
      return data ?? [];
    },
    enabled: !!user?.id,
  });

  const prefsMap: Record<string, { email: boolean; discord: boolean }> = Object.fromEntries(
    prefs.map((p: { category: string; opted_in: boolean; discord_opted_in: boolean }) => [
      p.category,
      { email: p.opted_in, discord: p.discord_opted_in ?? true },
    ])
  );
  // Missing row: marketing (opt-in) is off, other categories on.
  const isEmailOn  = (cat: string) => prefsMap[cat]?.email   ?? defaultEmailOptIn(cat);
  const isDiscordOn = (cat: string) => prefsMap[cat]?.discord ?? true;

  // ── Handlers ──────────────────────────────────────────────────────────────
  const handleSaveName = async () => {
    const trimmed = displayName.trim();
    if (!trimmed || !user?.id) return;
    setNameSaving(true); setNameError('');
    await supabase.rpc('ensure_profile');
    const { error: err } = await supabase.from('profiles').update({ name: trimmed }).eq('id', user.id);
    setNameSaving(false);
    if (err) { setNameError(err.message); }
    else { setNameSuccess(true); queryClient.invalidateQueries({ queryKey: ['profile', user.id] }); setTimeout(() => setNameSuccess(false), 3000); }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(''); setPwErrorField(null); setPwSuccess(false);
    if (!isPasswordValid(newPassword)) { setPwError(t('passwordTooShort')); setPwErrorField('new'); focusPwError(); return; }
    if (newPassword !== confirmPassword) { setPwError(t('passwordMismatch')); setPwErrorField('confirm'); focusPwError(); return; }
    setPwSaving(true);
    const { error: err } = await supabase.auth.updateUser({ password: newPassword });
    setPwSaving(false);
    if (err) { setPwError(err.message); return; }
    setPwSuccess(true); setNewPassword(''); setConfirmPassword('');
    setTimeout(() => setPwSuccess(false), 4000);
  };

  // Discord is linked via OAuth (edge function discord-link) so the id is
  // proven to be owned by the user. /api/discord-assign-role verifies ownership
  // against the profile's discord_user_id, so the role is added after linking and
  // removed before unlinking.
  const discordAuthHeaders = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session?.access_token ?? ''}`,
    };
  };

  const handleConnectDiscord = async () => {
    setDiscordBusy(true); setDiscordError('');
    const { data, error } = await supabase.functions.invoke('discord-link', { body: { action: 'start' } });
    if (error || !data?.url) {
      setDiscordBusy(false);
      setDiscordError(t('discordLinkError'));
      return;
    }
    window.location.href = data.url;
  };

  const handleDisconnectDiscord = async () => {
    if (!profile?.discord_user_id) return;
    setDiscordBusy(true); setDiscordError('');
    await fetch('/api/discord-assign-role', {
      method: 'POST',
      headers: await discordAuthHeaders(),
      body: JSON.stringify({ discord_user_id: profile.discord_user_id, action: 'remove' }),
    }).catch(() => {});
    // The function removes the roles as well. The call above covers sites that have the member role only in Vercel.
    const { error } = await supabase.functions.invoke('discord-link', { body: { action: 'unlink' } });
    setDiscordBusy(false);
    if (error) { setDiscordError(t('discordUnlinkError')); return; }
    queryClient.invalidateQueries({ queryKey: ['profile', user?.id] });
  };

  // Return from Discord's approval page: /app/profil?discord=<result>. `confirm` = approved: the account is linked
  // by this page, with the proof in the fragment, so that only the person who started it here can get it.
  useEffect(() => {
    if (!user?.id) return;
    const params = new URLSearchParams(window.location.search);
    const returned = params.get('discord');
    if (!returned) return;
    const proof = window.location.hash.slice(1);
    params.delete('discord');
    const qs = params.toString();
    window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : ''));

    (async () => {
      let result = returned;
      if (returned === 'confirm') {
        const { data, error } = await supabase.functions.invoke('discord-link', { body: { action: 'confirm', proof } });
        result = error ? 'error' : data?.result ?? 'error';
      }
      if (result !== 'linked') {
        if (result !== 'cancelled') setDiscordError(t(`discordLinkResult_${result}`, { defaultValue: t('discordLinkError') }));
        return;
      }
      const { data } = await supabase.from('profiles').select('discord_user_id').eq('id', user.id).maybeSingle();
      if (data?.discord_user_id) {
        await fetch('/api/discord-assign-role', {
          method: 'POST',
          headers: await discordAuthHeaders(),
          body: JSON.stringify({ discord_user_id: data.discord_user_id, action: 'add' }),
        }).catch(() => {});
      }
      queryClient.invalidateQueries({ queryKey: ['profile', user.id] });
      setDiscordSuccess(true);
      setTimeout(() => setDiscordSuccess(false), 4000);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleEmailToggle = async (category: string, value: boolean) => {
    if (!user?.id) return;
    setToggling(`email-${category}`);
    await supabase.from('email_preferences').upsert(
      { user_id: user.id, category, opted_in: value, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,category' }
    );
    queryClient.invalidateQueries({ queryKey: ['email-prefs', user.id] });
    setToggling(null);
  };

  const handleDiscordToggle = async (category: string, value: boolean) => {
    if (!user?.id) return;
    setToggling(`discord-${category}`);
    await supabase.from('email_preferences').upsert(
      // opted_in is sent along so a new row never changes the email choice.
      { user_id: user.id, category, discord_opted_in: value, opted_in: isEmailOn(category), updated_at: new Date().toISOString() },
      { onConflict: 'user_id,category' }
    );
    queryClient.invalidateQueries({ queryKey: ['email-prefs', user.id] });
    setToggling(null);
  };

  const handleDelete = async () => {
    setDeleting(true); setDeleteError('');
    try {
      const { data: json, error: fnError } = await supabase.functions.invoke('delete-account');
      if (fnError || !json?.success) {
        const body = fnError ? (await readFunctionError(fnError)).payload : json;
        setDeleteError(functionErrorText(t, body) ?? t('deleteErrorFailed'));
        setDeleting(false);
        return;
      }
      await signOut();
      navigate('/');
    } catch { setDeleteError(t('deleteErrorServer')); setDeleting(false); }
  };

  const hasDiscord = !!profile?.discord_user_id;

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t('title')} />
      <Navbar />
      <main className="container mx-auto px-4 py-10 max-w-lg">
        <h1 className="font-display text-3xl font-bold text-foreground mb-1">{t('title')}</h1>
        <p className="text-muted-foreground mb-8">{t('subtitle')}</p>

        {/* ── 1. Account ────────────────────────────────────────────────────── */}
        <Section icon={<User className="w-4 h-4" />} title={t('sectionAccount')}>
          {/* Display name */}
          <div className="space-y-3 pb-5 border-b border-border">
            <div className="space-y-1.5">
              <Label htmlFor="display-name">{t('name')}</Label>
              <Input
                id="display-name"
                autoComplete="name"
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
                placeholder={t('namePlaceholder')}
                onKeyDown={e => { if (e.key === 'Enter') handleSaveName(); }}
              />
            </div>
            {nameError && <StatusMessage kind="error" className="text-sm">{nameError}</StatusMessage>}
            {nameSuccess && (
              <StatusMessage kind="status" className="text-sm text-success flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" /> {t('saved')}
              </StatusMessage>
            )}
            <Button onClick={handleSaveName} size="sm" disabled={nameSaving || !displayName.trim()}>
              {nameSaving ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{t('saving')}</> : t('saveName')}
            </Button>
          </div>

          {/* E-post */}
          <div className="py-5 border-b border-border">
            <div className="flex items-center gap-2 mb-1">
              <Mail className="w-3.5 h-3.5 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">{t('emailLabel')}</p>
            </div>
            <p className="text-sm text-muted-foreground">{user?.email}</p>
          </div>

          {/* Password */}
          <div className="pt-5">
            <button
              className="flex items-center justify-between w-full text-left group"
              aria-expanded={showPassword}
              onClick={() => setShowPassword(v => !v)}
            >
              <div className="flex items-center gap-2">
                <KeyRound className="w-3.5 h-3.5 text-muted-foreground" />
                <span className="text-sm font-medium text-foreground">{t('changePassword')}</span>
              </div>
              {showPassword
                ? <ChevronUp className="w-4 h-4 text-muted-foreground" />
                : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
            </button>

            {showPassword && (
              <form ref={pwFormRef} onSubmit={handleSavePassword} className="mt-4 space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="new-password">{t('newPassword')}</Label>
                  <PasswordInput id="new-password" value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    placeholder={t('newPasswordHint')} autoComplete="new-password"
                    {...fieldErrorProps(pwErrorField === 'new', 'password-error')} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="confirm-password">{t('confirmPassword')}</Label>
                  <PasswordInput id="confirm-password" value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    placeholder={t('confirmPasswordPlaceholder')} autoComplete="new-password"
                    {...fieldErrorProps(pwErrorField === 'confirm', 'password-error')} />
                </div>
                {pwError && <StatusMessage kind="error" id="password-error" className="text-sm">{pwError}</StatusMessage>}
                {pwSuccess && (
                  <StatusMessage kind="status" className="text-sm text-success flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" /> {t('passwordUpdated')}
                  </StatusMessage>
                )}
                <Button type="submit" size="sm" disabled={pwSaving || !newPassword || !confirmPassword}>
                  {pwSaving ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{t('saving')}</> : t('updatePassword')}
                </Button>
              </form>
            )}
          </div>
        </Section>

        <TwoStepLogin />

        {/* ── 2. Discord ──────────────────────────────────────────────────── */}
        <Section icon={<DiscordIcon className="w-4 h-4" />} title={t('sectionDiscord')}>
          {hasDiscord ? (
            <div className="flex items-center justify-between gap-4 mb-4 p-3 rounded-lg bg-discord/[0.08] border border-discord/20">
              <div>
                <p className="text-sm font-medium text-foreground">{t('discordIdConnected')}</p>
                <p className="text-xs text-muted-foreground font-mono mt-0.5">{profile.discord_user_id}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="text-destructive border-destructive/40 hover:bg-destructive/10 hover:text-destructive shrink-0"
                onClick={handleDisconnectDiscord}
                disabled={discordBusy}
              >
                {discordBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : t('discordIdRemove')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground mb-4">{t('discordIdDesc', { botName: siteSettings.discordBotName })}</p>
          )}

          <div className="space-y-3">
            {discordError && <StatusMessage kind="error" className="text-sm">{discordError}</StatusMessage>}
            {discordSuccess && (
              <StatusMessage kind="status" className="text-sm text-success flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" /> {t('discordIdSaved')}
              </StatusMessage>
            )}

            {!hasDiscord && (
              <Button size="sm" onClick={handleConnectDiscord} disabled={discordBusy}>
                {discordBusy
                  ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{t('discordConnecting')}</>
                  : <><DiscordIcon className="w-3.5 h-3.5 mr-1.5" />{t('discordConnect')}</>}
              </Button>
            )}

            <p className="text-xs text-muted-foreground">{t('discordIdNote')}</p>
          </div>
        </Section>

        {/* ── 3. Notifications ──────────────────────────────────────────────────── */}
        <Section icon={<Bell className="w-4 h-4" />} title={t('sectionNotifications')}>
          {/* Column headings */}
          <div className="flex items-center mb-3 pr-1">
            <div className="flex-1" />
            <div className="flex gap-5 shrink-0">
              <span className="text-xs font-medium text-muted-foreground w-14 text-center">{t('notifEmail')}</span>
              <span className={`text-xs font-medium w-14 text-center ${hasDiscord ? 'text-discord' : 'text-muted-foreground'}`}>
                Discord
              </span>
            </div>
          </div>

          <div className="space-y-4">
            {EMAIL_CATEGORIES.map((cat) => (
              <div key={cat.id} className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-medium text-foreground leading-tight">{cat.label}</span>
                    {cat.required && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded shrink-0">
                        <Lock className="w-2.5 h-2.5" />
                        {t('required')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-tight">{cat.description}</p>
                </div>

                <div className="flex gap-5 shrink-0 pr-1">
                  {/* E-post toggle */}
                  <div className="w-14 flex justify-center">
                    <Switch
                      checked={cat.required ? true : isEmailOn(cat.id)}
                      disabled={cat.required || toggling === `email-${cat.id}`}
                      onCheckedChange={val => !cat.required && handleEmailToggle(cat.id, val)}
                      aria-label={t('notifAriaEmail', { label: cat.label })}
                    />
                  </div>

                  {/* Discord toggle */}
                  <div className="w-14 flex justify-center" title={!hasDiscord ? t('notifDiscordDisabled') : undefined}>
                    <Switch
                      checked={hasDiscord && (cat.required ? true : isDiscordOn(cat.id))}
                      disabled={!hasDiscord || cat.required || toggling === `discord-${cat.id}`}
                      onCheckedChange={val => hasDiscord && !cat.required && handleDiscordToggle(cat.id, val)}
                      aria-label={t('notifAriaDiscord', { label: cat.label })}
                      className={!hasDiscord ? 'opacity-30' : ''}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {!hasDiscord && (
            <p className="mt-4 text-xs text-muted-foreground italic">
              {t('notifDiscordDisabled')}
            </p>
          )}
        </Section>

        {/* ── 4. Interface ───────────────────────────────────────────────── */}
        <Section icon={<Settings className="w-4 h-4" />} title={t('sectionInterface')}>
          {/* Language (hidden when the site only offers one) */}
          {enabledLanguages.length > 1 && (
            <div className="pb-5 border-b border-border">
              <p id="profile-language" className="text-sm font-medium text-foreground mb-1">{t('languageTitle')}</p>
              <p className="text-xs text-muted-foreground mb-3">{t('languageDesc')}</p>
              <div role="group" aria-labelledby="profile-language" className="flex flex-wrap gap-2">
                {enabledLanguages.map((code) => (
                  <Button key={code} aria-pressed={language === code} variant={language === code ? 'default' : 'outline'} size="sm" onClick={() => setLanguage(code)}>
                    {languageName(code)}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {/* Valuta */}
          <div className="py-5 border-b border-border">
            <div className="flex items-center gap-1.5 mb-1">
              <Coins className="w-3.5 h-3.5 text-muted-foreground" />
              <p id="profile-currency" className="text-sm font-medium text-foreground">{t('currencyLabel')}</p>
            </div>
            <p className="text-xs text-muted-foreground mb-3">{t('currencyDesc')}</p>
            <div role="group" aria-labelledby="profile-currency" className="flex gap-2">
              <Button aria-pressed={currency === 'SEK'} variant={currency === 'SEK' ? 'default' : 'outline'} size="sm"
                onClick={() => setCurrency('SEK')} disabled={currencySaving}>SEK</Button>
              <Button aria-pressed={currency === 'EUR'} variant={currency === 'EUR' ? 'default' : 'outline'} size="sm"
                onClick={() => setCurrency('EUR')} disabled={currencySaving} title={t('currencyApprox')}>
                EUR <span className="text-xs ml-1">{t('currencyApproxShort')}</span>
              </Button>
            </div>
          </div>

          {/* Tax (VAT per the tax profile); hidden when no tax is added */}
          {taxApplies(taxProfile) && (
          <div className="pt-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-1.5">
                  <span id="profile-vat" className="text-sm font-medium text-foreground">{t('vatLabel', { tax: taxName(taxProfile, language) })}</span>
                  <Popover>
                    <PopoverTrigger
                      type="button"
                      aria-label={t('vatInfo', { tax: taxName(taxProfile, language) })}
                      className="-m-1.5 rounded-full p-1.5 text-muted-foreground hover:text-foreground"
                    >
                      <Info className="w-3.5 h-3.5" aria-hidden="true" />
                    </PopoverTrigger>
                    <PopoverContent side="top" align="start" className="w-64 p-3 text-xs leading-relaxed text-muted-foreground">
                      {t(taxProfile.pricesIncludeTax ? 'vatTooltipIncl' : 'vatTooltipExcl', { tax: taxName(taxProfile, language) })}
                    </PopoverContent>
                  </Popover>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">{t('vatDesc', { tax: taxName(taxProfile, language), rate: taxProfile.rate })}</p>
              </div>
              <Switch aria-labelledby="profile-vat" checked={showVat} onCheckedChange={setShowVat} disabled={currencySaving} />
            </div>
          </div>
          )}
        </Section>

        {user && <OwnInstructorPage userId={user.id} />}

        {/* ── 5. Delete account ─────────────────────────────────────────────── */}
        <Section icon={<Trash2 className="w-4 h-4" />} title={t('deleteTitle')} danger>
          <p className="text-sm text-muted-foreground mb-5">{t('deleteDesc')}</p>

          {!deleteConfirm ? (
            <Button
              variant="outline"
              size="sm"
              className="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive hover:border-destructive"
              onClick={() => setDeleteConfirm(true)}
            >
              <Trash2 className="w-3.5 h-3.5 mr-1.5" />
              {t('deleteButton')}
            </Button>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start gap-3 bg-destructive/10 border border-destructive/20 rounded-lg p-4">
                <AlertTriangle className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
                <p className="text-sm text-destructive leading-relaxed">{t('deleteConfirm')}</p>
              </div>
              {deleteError && <StatusMessage kind="error" className="text-sm">{deleteError}</StatusMessage>}
              <div className="flex gap-3">
                <Button variant="outline" size="sm" className="flex-1"
                  onClick={() => { setDeleteConfirm(false); setDeleteError(''); }} disabled={deleting}>
                  {t('deleteCancel')}
                </Button>
                <Button size="sm" className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground"
                  onClick={handleDelete} disabled={deleting}>
                  {deleting
                    ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{t('deleting')}</>
                    : t('deleteConfirmButton')}
                </Button>
              </div>
            </div>
          )}
        </Section>
      </main>
    </div>
  );
}

export default function AppProfile() {
  return (
    <ProtectedRoute>
      <ProfileContent />
    </ProtectedRoute>
  );
}
