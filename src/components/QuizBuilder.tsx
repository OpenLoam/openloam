import '@/i18n/adminTexts';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Plus, Trash2, GripVertical, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type QuizQuestion = {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
};

interface QuizBuilderProps {
  questions: QuizQuestion[];
  onChange: (questions: QuizQuestion[]) => void;
}

function newQuestion(): QuizQuestion {
  return {
    id: crypto.randomUUID(),
    question: '',
    options: ['', ''],
    correctIndex: 0,
    explanation: '',
  };
}

export function QuizBuilder({ questions, onChange }: QuizBuilderProps) {
  const { t } = useTranslation('admin');
  const update = (index: number, patch: Partial<QuizQuestion>) => {
    const next = questions.map((q, i) => i === index ? { ...q, ...patch } : q);
    onChange(next);
  };

  const updateOption = (qIndex: number, oIndex: number, value: string) => {
    const opts = [...questions[qIndex].options];
    opts[oIndex] = value;
    update(qIndex, { options: opts });
  };

  const addOption = (qIndex: number) => {
    const opts = [...questions[qIndex].options, ''];
    update(qIndex, { options: opts });
  };

  const removeOption = (qIndex: number, oIndex: number) => {
    const opts = questions[qIndex].options.filter((_, i) => i !== oIndex);
    const correct = questions[qIndex].correctIndex;
    update(qIndex, {
      options: opts,
      // The mark stays on the same answer. The correct one itself can't be removed (its button is disabled).
      correctIndex: oIndex < correct ? correct - 1 : correct,
    });
  };

  const removeQuestion = (index: number) => {
    onChange(questions.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-4">
      {questions.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-4 border border-dashed border-border rounded-lg">
          {t('quiz.empty')}
        </p>
      )}

      {questions.map((q, qi) => (
        <div key={q.id} className="border border-border rounded-xl p-4 space-y-3 bg-muted/20">
          <div className="flex items-start gap-2">
            <GripVertical className="w-4 h-4 text-muted-foreground mt-2.5 flex-shrink-0" />
            <div className="flex-1 space-y-3">
              {/* Question text */}
              <div className="flex items-start gap-2">
                <div className="flex-1 space-y-1">
                  <Label htmlFor={`quiz-${q.id}-question`} className="text-xs text-muted-foreground">{t('quiz.questionN', { n: qi + 1 })}</Label>
                  <Textarea
                    id={`quiz-${q.id}-question`}
                    value={q.question}
                    onChange={e => update(qi, { question: e.target.value })}
                    placeholder={t('quiz.questionPlaceholder')}
                    rows={2}
                    className="resize-none"
                  />
                </div>
                <Button
                  aria-label={`${t('pages.fields.removeQuestion')}: ${t('quiz.questionN', { n: qi + 1 })}`} title={t('pages.fields.removeQuestion')}
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive mt-5 flex-shrink-0"
                  onClick={() => removeQuestion(qi)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>

              {/* Answer options */}
              <div role="group" aria-labelledby={`quiz-${q.id}-options`} className="space-y-2">
                <Label id={`quiz-${q.id}-options`} className="text-xs text-muted-foreground">
                  {t('quiz.optionsLabel')}
                </Label>
                {q.options.map((opt, oi) => (
                  <div key={oi} className="flex items-center gap-2">
                    <button
                      aria-label={`${t('quiz.markCorrect')}: ${opt || t('quiz.optionN', { n: oi + 1 })}`}
                      type="button"
                      aria-pressed={q.correctIndex === oi}
                      onClick={() => update(qi, { correctIndex: oi })}
                      className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                        q.correctIndex === oi
                          ? 'border-success bg-success text-white'
                          : 'border-border hover:border-success/50'
                      }`}
                      title={t('quiz.markCorrect')}
                    >
                      {q.correctIndex === oi && <Check className="w-3 h-3" />}
                    </button>
                    <Input
                      aria-label={t('quiz.optionN', { n: oi + 1 })}
                      value={opt}
                      onChange={e => updateOption(qi, oi, e.target.value)}
                      placeholder={t('quiz.optionN', { n: oi + 1 })}
                      className="flex-1 h-8 text-sm"
                    />
                    {q.options.length > 2 && (
                      <Button
                        aria-label={`${t('common.remove')}: ${opt || t('quiz.optionN', { n: oi + 1 })}`}
                        title={q.correctIndex === oi ? t('quiz.correctNotRemovable') : t('common.remove')}
                        disabled={q.correctIndex === oi}
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                        onClick={() => removeOption(qi, oi)}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                ))}
                {q.options.length < 6 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-xs h-7 text-muted-foreground"
                    onClick={() => addOption(qi)}
                  >
                    <Plus className="w-3 h-3 mr-1" />
                    {t('quiz.addOption')}
                  </Button>
                )}
              </div>

              {q.options.some((o) => !o.trim()) && (
                <p className="text-xs text-muted-foreground">
                  {t(q.options[q.correctIndex]?.trim() ? 'quiz.incomplete' : 'quiz.correctEmpty')}
                </p>
              )}

              {/* Explanation */}
              <div className="space-y-1">
                <Label htmlFor={`quiz-${q.id}-explanation`} className="text-xs text-muted-foreground">
                  {t('quiz.explanation')}
                </Label>
                <Textarea
                  id={`quiz-${q.id}-explanation`}
                  value={q.explanation}
                  onChange={e => update(qi, { explanation: e.target.value })}
                  placeholder={t('quiz.explanationPlaceholder')}
                  rows={2}
                  className="resize-none text-sm"
                />
              </div>
            </div>
          </div>
        </div>
      ))}

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full gap-1.5"
        onClick={() => onChange([...questions, newQuestion()])}
      >
        <Plus className="w-3.5 h-3.5" />
        {t('quiz.addQuestion')}
      </Button>
    </div>
  );
}
