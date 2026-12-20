'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { CalendarOff, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { createDataClient } from '@/lib/data/client';
import { isOutOfOffice } from '@/lib/out-of-office';
import { useNow } from '@/hooks/use-now';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const HOUR = 60 * 60 * 1000;
const PRESETS: { key: string; ms: number }[] = [
  { key: 'preset1h', ms: HOUR },
  { key: 'preset4h', ms: 4 * HOUR },
  { key: 'preset1d', ms: 24 * HOUR },
  { key: 'preset3d', ms: 3 * 24 * HOUR },
  { key: 'preset1w', ms: 7 * 24 * HOUR },
];

/** "Fri, 26 Dec, 18:30" in the viewer's locale and time zone. */
export function formatOutOfOfficeUntil(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Set (or clear) a member's out of office. Returns the stored value. */
export async function saveOutOfOffice(
  userId: string,
  until: Date | null,
): Promise<{ until: string | null; error: boolean }> {
  const { data, error } = await createDataClient().rpc('set_out_of_office', {
    p_user_id: userId,
    p_until: until ? until.toISOString() : null,
  });
  if (error) return { until: null, error: true };
  return { until: (data as string | null) ?? null, error: false };
}

/**
 * Out-of-office button for one member: pick hours or days away, or come
 * back now. Used on your own profile and, by admins, on the roster.
 */
export function OutOfOfficeControl({
  userId,
  until,
  onChange,
  size = 'sm',
}: {
  userId: string;
  until: string | null | undefined;
  onChange: (until: string | null) => void;
  size?: 'sm' | 'default';
}) {
  const t = useTranslations('Settings.outOfOffice');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [amount, setAmount] = useState('2');
  const [unit, setUnit] = useState<'hours' | 'days'>('days');
  const now = useNow();

  const away = isOutOfOffice(until, now);

  async function apply(next: Date | null) {
    setSaving(true);
    const res = await saveOutOfOffice(userId, next);
    setSaving(false);
    if (res.error) {
      toast.error(t('saveFailed'));
      return;
    }
    onChange(res.until);
    setOpen(false);
    toast.success(
      res.until
        ? t('setToast', { until: formatOutOfOfficeUntil(res.until) })
        : t('clearedToast'),
    );
  }

  const n = Number(amount);
  const customValid =
    Number.isInteger(n) && n >= 1 && n <= (unit === 'hours' ? 720 : 90);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant={away ? 'secondary' : 'outline'} size={size} disabled={saving}>
            {saving ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CalendarOff className="size-4" />
            )}
            {away ? t('changeButton') : t('setButton')}
          </Button>
        }
      />
      <PopoverContent align="end" className="w-72">
        <p className="text-xs font-medium text-muted-foreground">{t('awayFor')}</p>
        <div className="grid grid-cols-3 gap-1.5">
          {PRESETS.map((p) => (
            <Button
              key={p.key}
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => apply(new Date(Date.now() + p.ms))}
            >
              {t(p.key)}
            </Button>
          ))}
        </div>
        <p className="text-xs font-medium text-muted-foreground">{t('custom')}</p>
        <div className="flex items-center gap-1.5">
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-20"
            aria-label={t('amount')}
          />
          <Select value={unit} onValueChange={(v) => v && setUnit(v as 'hours' | 'days')}>
            <SelectTrigger className="w-24">
              <SelectValue>{t(unit)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="hours">{t('hours')}</SelectItem>
              <SelectItem value="days">{t('days')}</SelectItem>
            </SelectContent>
          </Select>
          <Button
            size="sm"
            disabled={saving || !customValid}
            onClick={() =>
              apply(new Date(Date.now() + n * (unit === 'hours' ? HOUR : 24 * HOUR)))
            }
          >
            {t('set')}
          </Button>
        </div>
        {away && (
          <Button variant="ghost" size="sm" disabled={saving} onClick={() => apply(null)}>
            {t('backNow')}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
