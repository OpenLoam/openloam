import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Check, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useTranslation } from 'react-i18next';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';

export function ModuleDialog({
  open, onClose, courseId, nextPosition,
}: {
  open: boolean;
  onClose: () => void;
  courseId: string | null;
  nextPosition: number;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { guard } = useUnsavedForm({ title }, { open });
  const close = () => guard(() => { setTitle(''); onClose(); });

  const handleSave = async () => {
    if (!title.trim() || !courseId) return;
    setSaving(true);
    setError('');
    const { error: err } = await supabase.from('modules').insert({
      course_id: courseId,
      title: title.trim(),
      position: nextPosition,
    });
    setSaving(false);
    if (err) { setError(err.message); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
    setTitle('');
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">{t('courses.newModule')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {error && (
            <div className="bg-destructive/10 text-destructive text-sm rounded-lg px-4 py-3 border border-destructive/20">
              {error}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="module-title">{t('moduleDialog.title')}</Label>
            <Input id="module-title" value={title} onChange={e => setTitle(e.target.value)} placeholder={t('moduleDialog.titlePlaceholder')} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>{t('common.cancel')}</Button>
          <Button onClick={handleSave} disabled={saving || !title.trim()}>
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
            {t('moduleDialog.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
