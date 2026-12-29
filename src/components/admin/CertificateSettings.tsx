import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DownloadCertificateButton } from '@/components/certificates/DownloadCertificateButton';
import { CERTIFICATE_TEXT_QUERY_KEY, useCertificateLook } from '@/hooks/useCertificateLook';
import {
  CERTIFICATE_FIELDS, CERTIFICATE_TEXT_KEY, MAX_CERTIFICATE_TEXT, parseCertificateTexts, serializeCertificateTexts,
  type CertificateTexts,
} from '@/lib/certificates/text';
import { sameFormValues } from '@/lib/leaveGuard';
import { LanguageButtons } from '@/components/admin/ContentLanguageTabs';
import { useContentLanguages } from '@/hooks/useContentLanguages';

/** Admin → Courses, below the list, admins only: the text on the course certificates. The look follows the theme. */
export function CertificateSettings() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { look, isLoaded } = useCertificateLook();
  const [texts, setTexts] = useState<CertificateTexts | null>(null);
  const { enabled, lang, setLang } = useContentLanguages();
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (isLoaded) setTexts((cur) => cur ?? look.texts); }, [isLoaded, look.texts]);
  useUnsavedGuard(!!texts && !sameFormValues(texts, look.texts));
  if (!texts) return null;

  const save = async () => {
    setSaving(true);
    const value = serializeCertificateTexts(texts);
    const { error } = await supabase.from('admin_settings').upsert({ key: CERTIFICATE_TEXT_KEY, value, updated_at: new Date().toISOString() });
    setSaving(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    const saved = parseCertificateTexts(value); // empty fields are back to the standard text
    setTexts(saved);
    queryClient.setQueryData(CERTIFICATE_TEXT_QUERY_KEY, saved);
    toast.success(t('certificates.saved'));
  };

  return (
    <details className="mt-6 max-w-lg bg-card border border-border rounded-xl card-shadow p-6">
      <summary className="font-semibold text-foreground cursor-pointer">{t('certificates.title')}</summary>
      <div className="space-y-4 pt-3">
        <p className="text-sm text-muted-foreground">{t('certificates.intro')}</p>
        <LanguageButtons languages={enabled} value={lang} onChange={setLang} label={t('certificates.language')} />
        {CERTIFICATE_FIELDS.map((field) => (
          <div key={field} className="space-y-1.5">
            <Label htmlFor={`certificate-${field}`}>{t(`certificates.fields.${field}`)}</Label>
            <Input id={`certificate-${field}`} value={texts[lang][field]} maxLength={MAX_CERTIFICATE_TEXT}
              placeholder={field === 'signature' ? look.ownerName : undefined}
              onChange={(e) => setTexts({ ...texts, [lang]: { ...texts[lang], [field]: e.target.value } })} />
          </div>
        ))}
        <p className="text-xs text-muted-foreground">{t('certificates.hint')}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={save} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}{t('common.save')}
          </Button>
          <DownloadCertificateButton variant="outline" label={t('certificates.preview')} texts={parseCertificateTexts(serializeCertificateTexts(texts))}
            certificate={{
              id: '00000000-0000-0000-0000-000000000000', language: lang, issued_on: new Date().toISOString().slice(0, 10),
              participant_name: t('certificates.sampleName'), course_title: t('certificates.sampleCourse'),
            }} />
        </div>
      </div>
    </details>
  );
}
