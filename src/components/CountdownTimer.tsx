import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

interface CountdownTimerProps {
  targetDate: string | Date;
  className?: string;
}

interface TimeLeft {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isExpired: boolean;
}

function calculateTimeLeft(target: Date): TimeLeft {
  const diff = target.getTime() - Date.now();
  if (diff <= 0) return { days: 0, hours: 0, minutes: 0, seconds: 0, isExpired: true };

  return {
    days:    Math.floor(diff / (1000 * 60 * 60 * 24)),
    hours:   Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)),
    minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
    seconds: Math.floor((diff % (1000 * 60)) / 1000),
    isExpired: false,
  };
}

export function CountdownTimer({ targetDate, className = '' }: CountdownTimerProps) {
  const { t } = useTranslation('kampanj');
  const target = typeof targetDate === 'string' ? new Date(targetDate) : targetDate;

  const [timeLeft, setTimeLeft] = useState<TimeLeft>(calculateTimeLeft(target));

  // Milliseconds are a stable primitive value: the interval restarts only when the target changes,
  // not on every render (a new Date object per render would restart the interval each time).
  const targetMs = target.getTime();

  useEffect(() => {
    const timer = setInterval(() => {
      setTimeLeft(calculateTimeLeft(new Date(targetMs)));
    }, 1000);
    return () => clearInterval(timer);
  }, [targetMs]);

  if (timeLeft.isExpired) {
    return (
      <div className={`text-center text-muted-foreground text-sm ${className}`}>
        {t('public.expired')}
      </div>
    );
  }

  const units = [
    { value: timeLeft.days,    label: t('public.days') },
    { value: timeLeft.hours,   label: t('public.hours') },
    { value: timeLeft.minutes, label: t('public.minutes') },
    { value: timeLeft.seconds, label: t('public.seconds') },
  ];

  return (
    <div className={`flex items-center gap-2 justify-center ${className}`}>
      <span className="text-sm text-muted-foreground mr-1">{t('public.endsIn')}</span>
      {units.map((unit, i) => (
        <div key={unit.label} className="flex items-center gap-2">
          <div className="flex flex-col items-center">
            <div className="bg-card border border-border rounded-lg w-16 h-16 flex items-center justify-center">
              <span className="font-display text-2xl font-bold text-foreground tabular-nums">
                {String(unit.value).padStart(2, '0')}
              </span>
            </div>
            <span className="text-xs text-muted-foreground mt-1">{unit.label}</span>
          </div>
          {i < units.length - 1 && (
            <span className="text-xl font-bold text-muted-foreground mb-4">:</span>
          )}
        </div>
      ))}
    </div>
  );
}
