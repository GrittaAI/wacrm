'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { createDataClient } from '@/lib/data/client';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { WhatsAppConfig } from './whatsapp-config';
import { WahaConfig } from './waha-config';
import { isWahaEnabled } from '@/lib/whatsapp/waha-enabled';
import { cloudApiOffered } from '@/lib/whatsapp/site-provider';
import { canManageWhatsAppConnection } from '@/lib/auth/permissions';
import { FormCardSkeleton } from '@/components/skeletons/page-skeletons';
import { SettingsPanelHead } from './settings-panel-head';
import { Card, CardContent } from '@/components/ui/card';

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
 *
 * Where WAHA is on and the code-level switch in site-provider.ts keeps the
 * Cloud API off (the chat site today), everyone sees one option, "Connect
 * your WhatsApp", with no picker (docs/DECISIONS.md, 2026-12-23).
 */
export function WhatsAppSettings() {
  const t = useTranslations('Settings.waha');
  const { accountId, accountRole } = useAuth();
  const isOwner = accountRole
    ? canManageWhatsAppConnection(accountRole)
    : false;
  const [active, setActive] = useState<Provider>('meta');
  const [shown, setShown] = useState<Provider>('meta');
  const [ready, setReady] = useState(false);
  // No WhatsApp connection at all yet: nothing to lose by linking at once.
  const [none, setNone] = useState(false);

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
      // Where WAHA is on and nothing is linked yet, open on WAHA so the
      // owner sees the QR code straight away.
      setShown(!data && isWahaEnabled() ? 'waha' : p);
      setNone(!data);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (!isWahaEnabled() && !(ready && active === 'waha')) {
    return <WhatsAppConfig />;
  }

  if (isWahaEnabled() && !cloudApiOffered()) {
    // An account already on the Cloud API (set up before this switch) keeps
    // that link: this site offers no way back to it, so it shows no link
    // button that would replace it.
    if (ready && active === 'meta' && !none) {
      return (
        <section className="animate-in fade-in-50 duration-200">
          <SettingsPanelHead
            title={t('connectTitle')}
            description={t('connectDesc')}
          />
          <Card className="max-w-2xl" data-testid="whatsapp-already-connected">
            <CardContent className="text-muted-foreground py-5 text-sm">
              {t('alreadyConnected')}
            </CardContent>
          </Card>
        </section>
      );
    }
    if (!ready) return <FormCardSkeleton />;
    return (
      <WahaConfig
        onSaved={() => setActive('waha')}
        autoLink={isOwner && ready && (none || active === 'waha')}
      />
    );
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
      <p className="text-foreground text-sm font-medium">
        {t('providerTitle')}
      </p>
      <p className="text-muted-foreground mt-1 mb-3 text-xs">
        {t('providerDesc')}
      </p>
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
                'focus-visible:ring-ring min-h-11 cursor-pointer rounded-lg border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none',
                selected
                  ? 'border-primary bg-primary/10'
                  : 'border-border bg-card hover:bg-muted'
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-foreground text-sm font-medium">
                  {o.name}
                </span>
                {ready && active === o.id && (
                  <span className="bg-primary/15 text-primary rounded-full px-2 py-0.5 text-[11px] font-medium">
                    {t('inUse')}
                  </span>
                )}
              </span>
              <span className="text-muted-foreground mt-1 block text-xs">
                {o.desc}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return shown === 'waha' ? (
    <WahaConfig
      providerSwitch={picker}
      onSaved={() => setActive('waha')}
      autoLink={ready && (none || active === 'waha')}
    />
  ) : (
    <WhatsAppConfig providerSwitch={picker} />
  );
}
