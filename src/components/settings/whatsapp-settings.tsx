'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { createDataClient } from '@/lib/data/client';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { WhatsAppConfig } from './whatsapp-config';
import { WahaConfig } from './waha-config';
import { isWahaEnabled } from '@/lib/whatsapp/waha-enabled';
import { canManageWhatsAppConnection } from '@/lib/auth/permissions';
import { FormCardSkeleton } from '@/components/skeletons/page-skeletons';

type Provider = 'meta' | 'waha';

/**
 * Settings → WhatsApp. Lets the owner pick the provider (official Cloud
 * API or self-hosted WAHA) and shows that provider's form. Picking a
 * tile only changes the form shown; the account switches when that
 * form is saved.
 *
 * Where WAHA is turned off (NEXT_PUBLIC_WAHA_ENABLED), only the Cloud API
 * form shows, unless the account is already on WAHA and needs the picker
 * to switch back.
 */
export function WhatsAppSettings() {
  const t = useTranslations('Settings.waha');
  const { accountId, accountRole } = useAuth();
  const isOwner = accountRole ? canManageWhatsAppConnection(accountRole) : false;
  const [active, setActive] = useState<Provider>('meta');
  const [shown, setShown] = useState<Provider>('meta');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    (async () => {
      const { data } = await createDataClient()
        .from('whatsapp_config')
        .select('provider')
        .eq('account_id', accountId)
        .maybeSingle();
      if (cancelled) return;
      const p: Provider = data?.provider === 'waha' ? 'waha' : 'meta';
      setActive(p);
      setShown(p);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (!isWahaEnabled() && !(ready && active === 'waha')) {
    return <WhatsAppConfig />;
  }

  // Only the owner can switch providers, so admins see just the
  // provider in use, with no picker.
  if (!isOwner) {
    if (!ready) return <FormCardSkeleton />;
    return active === 'waha' ? <WahaConfig /> : <WhatsAppConfig />;
  }

  const options: Array<{ id: Provider; name: string; desc: string }> = [
    { id: 'meta', name: t('metaName'), desc: t('metaDesc') },
    { id: 'waha', name: t('wahaName'), desc: t('wahaDesc') },
  ];

  const picker = (
    <div className="mb-6" role="radiogroup" aria-label={t('providerTitle')}>
      <p className="text-sm font-medium text-foreground">{t('providerTitle')}</p>
      <p className="mt-1 mb-3 text-xs text-muted-foreground">{t('providerDesc')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {options.map((o) => {
          const selected = shown === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setShown(o.id)}
              className={cn(
                'min-h-11 cursor-pointer rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected ? 'border-primary bg-primary/10' : 'border-border bg-card hover:bg-muted',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">{o.name}</span>
                {ready && active === o.id && (
                  <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                    {t('inUse')}
                  </span>
                )}
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">{o.desc}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return shown === 'waha' ? (
    <WahaConfig providerSwitch={picker} onSaved={() => setActive('waha')} />
  ) : (
    <WhatsAppConfig providerSwitch={picker} />
  );
}
