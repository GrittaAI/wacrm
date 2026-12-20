'use client';

import { useEffect, useState } from 'react';
import { CalendarOff } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { createDataClient } from '@/lib/data/client';
import { isOutOfOffice } from '@/lib/out-of-office';
import { useAuth } from '@/hooks/use-auth';
import { useNow } from '@/hooks/use-now';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  OutOfOfficeControl,
  formatOutOfOfficeUntil,
} from './out-of-office-control';

/** Your own out of office, on the profile page. */
export function OutOfOfficeCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.outOfOffice');
  const { user } = useAuth();
  const [until, setUntil] = useState<string | null | undefined>(undefined);
  const now = useNow();

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    // Read on its own (not in useAuth's profile select) so the profile
    // still loads on a database without migration 067.
    createDataClient()
      .from('profiles')
      .select('out_of_office_until')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        setUntil(error ? undefined : ((data?.out_of_office_until as string | null) ?? null));
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  if (!user?.id || until === undefined) return null;
  const away = isOutOfOffice(until, now);

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <CalendarOff className="size-4 text-primary" />
          {t('title')}
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          {t('description')}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-foreground">
          {away && until
            ? t('awayUntil', { until: formatOutOfOfficeUntil(until) })
            : t('available')}
        </p>
        <OutOfOfficeControl userId={user.id} until={until} onChange={setUntil} />
      </CardContent>
    </Card>
  );
}
