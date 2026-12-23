'use client';

import { useState, useSyncExternalStore } from 'react';
import {
  Bell,
  BellRing,
  CircleAlert,
  CircleCheck,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useNotifySoundPref } from '@/hooks/use-browser-notifications';
import { useNotificationPermission } from '@/hooks/use-notification-permission';
import { writeNotifySoundPref } from '@/lib/notifications/browser-notify';
import {
  ensurePushSubscription,
  isIosDevice,
  isStandaloneApp,
  requestNotificationPermission,
  showDeviceNotification,
} from '@/lib/notifications/push-client';

const noop = () => () => {};

/**
 * "Notifications" card. Notifications are always on (there is no off
 * switch, docs/DECISIONS.md): this shows whether this device may show
 * them, asks when it may not, and sends a real test push. The chime is
 * the one thing a person can turn off.
 */
export function BrowserNotificationsCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.browserNotifications');
  const sound = useNotifySoundPref();
  const permission = useNotificationPermission();
  const iosBrowser = useSyncExternalStore(
    noop,
    () => isIosDevice() && !isStandaloneApp(),
    () => false,
  );
  const [asking, setAsking] = useState(false);
  const [testing, setTesting] = useState(false);

  const ask = async () => {
    setAsking(true);
    try {
      const result = await requestNotificationPermission();
      if (result === 'denied') {
        toast.error(t('statusDenied'), { description: t('deniedHint') });
      }
    } finally {
      setAsking(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      await ensurePushSubscription();
      const res = await fetch('/api/push/test', { method: 'POST' });
      const result = res.ok
        ? ((await res.json()) as { sent: number })
        : { sent: 0 };
      if (result.sent > 0) {
        toast.success(t('testSent'));
        return;
      }
      // No push on this device (or the push service refused): show it
      // here so the person still sees what an alert looks like.
      const shown = await showDeviceNotification(t('testTitle'), {
        body: t('testBody'),
        tag: 'pushup-test-notification',
        url: '/notifications',
      });
      if (shown) toast.success(t('testShownHere'));
      else toast.error(t('testFailed'));
    } catch {
      toast.error(t('testFailed'));
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className={className} data-testid="notifications-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Bell className="size-4 text-muted-foreground" />
          {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          className="flex items-start gap-3 rounded-md border border-border p-3"
          data-testid="notifications-status"
          data-permission={permission}
        >
          {permission === 'granted' ? (
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 night:text-emerald-400" />
          ) : (
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 night:text-amber-400" />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-sm font-medium text-foreground">
              {permission === 'granted'
                ? t('statusGranted')
                : permission === 'denied'
                  ? t('statusDenied')
                  : permission === 'default'
                    ? t('statusDefault')
                    : t('unsupported')}
            </p>
            {permission === 'denied' && (
              <p className="text-xs text-muted-foreground">{t('deniedHint')}</p>
            )}
            {permission === 'unsupported' && iosBrowser && (
              <p className="text-xs text-muted-foreground">{t('iosHint')}</p>
            )}
            {(permission === 'default' || permission === 'denied') && (
              <Button
                type="button"
                size="sm"
                onClick={() => void ask()}
                disabled={asking}
              >
                {asking ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <BellRing className="size-4" />
                )}
                {permission === 'default' ? t('turnOn') : t('tryAgain')}
              </Button>
            )}
          </div>
        </div>

        <p className="text-xs text-muted-foreground">{t('alwaysOn')}</p>

        {permission === 'granted' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void sendTest()}
            disabled={testing}
            data-testid="notifications-test"
          >
            {testing ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <BellRing className="size-4" />
            )}
            {t('sendTest')}
          </Button>
        )}

        <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">
              {t('soundLabel')}
            </p>
            <p className="text-xs text-muted-foreground">{t('soundDesc')}</p>
          </div>
          <Switch
            checked={sound}
            onCheckedChange={(next) => writeNotifySoundPref(next)}
            aria-label={t('soundLabel')}
          />
        </div>
      </CardContent>
    </Card>
  );
}
