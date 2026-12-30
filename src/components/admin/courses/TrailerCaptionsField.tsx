import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Captions, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { languageName } from '@/lib/languages';
import { cleanVtt, MAX_CAPTIONS_LENGTH, type TrailerCaptions } from '@/lib/trailerCaptions';

/** Captions for a trailer that is a video file: a WebVTT file and its language. */
export function TrailerCaptionsField({ value, onChange, languages, defaultLanguage }: {
  value: TrailerCaptions | null;
  onChange: (value: TrailerCaptions | null) => void;
  languages: readonly string[];
  defaultLanguage: string;
}) {
  const { t } = useTranslation('admin');
  const input = useRef<HTMLInputElement>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    // A character can be up to four bytes; the length is checked again once the file is read.
    const vtt = /\.vtt$/i.test(file.name) && file.size <= MAX_CAPTIONS_LENGTH * 4 ? cleanVtt(await file.text()) : null;
    if (!vtt) { toast.error(t('courseDialog.captionsInvalid')); return; }
    onChange({ lang: value?.lang ?? defaultLanguage, vtt });
  };

  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium" id="trailer-captions-label">{t('courseDialog.captions')}</p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby="trailer-captions-label">
        <input ref={input} type="file" accept=".vtt,text/vtt" className="sr-only" tabIndex={-1} aria-hidden="true"
          data-testid="captions-file" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
          <Captions className="w-4 h-4 mr-1.5" />{t(value ? 'courseDialog.captionsReplace' : 'courseDialog.captionsChoose')}
        </Button>
        {value && (
          <>
            <Label htmlFor="captions-language" className="sr-only">{t('courseDialog.captionsLanguage')}</Label>
            <Select value={value.lang} onValueChange={(lang) => onChange({ ...value, lang })}>
              <SelectTrigger id="captions-language" className="w-40 h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[...new Set([...languages, value.lang])].map((code) => <SelectItem key={code} value={code}>{languageName(code)}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
              <X className="w-4 h-4 mr-1" />{t('courseDialog.captionsRemove')}
            </Button>
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('courseDialog.captionsHint')}</p>
    </div>
  );
}
