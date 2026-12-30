import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { TAX_PROFILE_QUERY_KEY, useTaxProfile } from '@/hooks/useTaxProfile';
import { useLanguages } from '@/hooks/useLanguages';
import { FALLBACK_LANGUAGE, languageName } from '@/lib/languages';
import { DEFAULT_TAX_PROFILE, TAX_PROFILE_KEY, isBlockedTaxCombo, parseTaxProfile, taxApplies, serializeTaxProfile, type TaxProfile } from '@/lib/taxProfile';

/** Admin → Settings: the tax profile. Saved in admin_settings.tax_profile. */
export function TaxProfileSettings() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { taxProfile, isLoaded } = useTaxProfile();
  const [country, setCountry] = useState(taxProfile.country);
  const { enabled } = useLanguages();
  /** English is the fallback for the others, so it can always be changed. */
  // Also a name someone has written in a language the site does not offer: that is where it went, and it can be moved
  const written = Object.keys(taxProfile.name).filter((l) => taxProfile.name[l] && taxProfile.name[l] !== DEFAULT_TAX_PROFILE.name[l]);
  const nameLanguages = [...new Set([...enabled, FALLBACK_LANGUAGE, ...written])];
  const [names, setNames] = useState<TaxProfile['name']>(taxProfile.name);
  const [rate, setRate] = useState(String(taxProfile.rate));
  const [includes, setIncludes] = useState(taxProfile.pricesIncludeTax);
  const [registered, setRegistered] = useState(taxProfile.registered);
  const [useStripeTax, setUseStripeTax] = useState(taxProfile.useStripeTax);
  const [busy, setBusy] = useState(false);

  const { loaded, saved } = useUnsavedForm({ country, names, rate, includes, registered, useStripeTax });
  useEffect(() => {
    if (!isLoaded) return;
    setCountry(taxProfile.country);
    setNames(taxProfile.name);
    setRate(String(taxProfile.rate));
    setIncludes(taxProfile.pricesIncludeTax);
    setRegistered(taxProfile.registered);
    setUseStripeTax(taxProfile.useStripeTax);
    loaded();
  }, [isLoaded, taxProfile, loaded]);

  const rateNum = Number(rate.replace(',', '.'));
  const applies = taxApplies({ ...taxProfile, rate: Number.isFinite(rateNum) ? rateNum : 0, registered });
  const valid = /^[A-Za-z]{2}$/.test(country.trim()) && rate.trim() !== '' && Number.isFinite(rateNum) && rateNum >= 0 && rateNum <= 100;

  const blocked = isBlockedTaxCombo({ registered, rate: Number.isFinite(rateNum) ? rateNum : 0, useStripeTax, pricesIncludeTax: includes });

  const save = async () => {
    if (blocked) { toast.error(t('taxProfile.blockedCombo')); return; }
    if (!valid) { toast.error(t('taxProfile.invalid')); return; }
    const next: TaxProfile = parseTaxProfile(JSON.stringify({
      v: 1, country, name: names, rate: rateNum, pricesIncludeTax: includes, registered, useStripeTax,
    }));
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: TAX_PROFILE_KEY, value: serializeTaxProfile(next), updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    saved();
    queryClient.setQueryData(TAX_PROFILE_QUERY_KEY, next);
    toast.success(t('taxProfile.saved'));
  };

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4">
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">{t('taxProfile.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('taxProfile.intro')}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="tax-country">{t('taxProfile.country')}</Label>
          <Input id="tax-country" value={country} maxLength={2} onChange={(e) => setCountry(e.target.value)} disabled={!isLoaded || busy} />
          <p className="text-xs text-muted-foreground">{t('taxProfile.countryHint')}</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="tax-rate">{t('taxProfile.rate')}</Label>
          <Input id="tax-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} disabled={!isLoaded || busy} />
          <p className="text-xs text-muted-foreground">{t('taxProfile.rateHint')}</p>
        </div>
        {nameLanguages.map((lang) => (
          <div key={lang} className="space-y-1">
            <Label htmlFor={`tax-name-${lang}`}>{t('taxProfile.nameIn', { language: languageName(lang) })}</Label>
            <Input id={`tax-name-${lang}`} value={names[lang] ?? ''} maxLength={40} disabled={!isLoaded || busy}
              onChange={(e) => setNames((n) => ({ ...n, [lang]: e.target.value }))} />
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground -mt-2">{t('taxProfile.nameHint')}</p>
      <div className="flex items-start gap-3">
        <Checkbox id="tax-includes" checked={includes} disabled={!isLoaded || busy} onCheckedChange={(v) => setIncludes(v === true)} />
        <div>
          <Label htmlFor="tax-includes" className="cursor-pointer">{t('taxProfile.pricesIncl')}</Label>
          <p className="text-xs text-muted-foreground">{t('taxProfile.pricesInclHint')}</p>
        </div>
      </div>
      <div className="flex items-start gap-3">
        <Checkbox id="tax-registered" checked={registered} disabled={!isLoaded || busy} onCheckedChange={(v) => setRegistered(v === true)} />
        <div>
          <Label htmlFor="tax-registered" className="cursor-pointer">{t('taxProfile.registered')}</Label>
          <p className="text-xs text-muted-foreground">{t('taxProfile.registeredHint')}</p>
        </div>
      </div>
      {!registered && <p className="text-sm text-amber-800" role="status">{t('taxProfile.unregisteredNote')}</p>}
      <div className="flex items-start gap-3">
        <Checkbox id="tax-stripe" checked={useStripeTax} disabled={!isLoaded || busy} onCheckedChange={(v) => setUseStripeTax(v === true)} />
        <div>
          <Label htmlFor="tax-stripe" className="cursor-pointer">{t('taxProfile.useStripeTax')}</Label>
          <p className="text-xs text-muted-foreground">{t('taxProfile.useStripeTaxHint')}</p>
        </div>
      </div>
      {registered && applies && useStripeTax && (
        <div className="space-y-1" role="status">
          <p className="text-sm text-amber-800">{t('taxProfile.stripeTaxOnNote')}</p>
          {!includes && <p className="text-sm text-amber-800 font-medium">{t('taxProfile.stripeTaxOnExclWarning')}</p>}
        </div>
      )}
      {applies && !useStripeTax && (
        <div className="space-y-1" role="status">
          <p className="text-sm text-muted-foreground">{t('taxProfile.stripeTaxOffNote')}</p>
        </div>
      )}
      {blocked && (
        <div className="space-y-2 rounded-md border border-destructive/40 p-3" role="alert">
          <p className="text-sm text-destructive font-medium">{t('taxProfile.blockedCombo')}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setUseStripeTax(true)}>{t('taxProfile.blockedFixStripe')}</Button>
            <Button size="sm" variant="outline" onClick={() => setIncludes(true)}>{t('taxProfile.blockedFixIncl')}</Button>
          </div>
        </div>
      )}
      <Button size="sm" onClick={save} disabled={!isLoaded || busy || !valid || blocked}>
        {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
        {t('taxProfile.save')}
      </Button>
    </div>
  );
}
