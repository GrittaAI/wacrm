'use client';

import { useEffect, useState } from 'react';
import { createDataClient } from '@/lib/data/client';
import { useAuth } from '@/hooks/use-auth';
import type { WhatsAppProvider } from '@/lib/whatsapp/provider';

/**
 * The account's WhatsApp provider ('meta' or 'waha'), or null while it
 * loads. Accounts without a WhatsApp config count as 'meta'.
 */
export function useWhatsAppProvider(): WhatsAppProvider | null {
  const { accountId } = useAuth();
  const [provider, setProvider] = useState<WhatsAppProvider | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    (async () => {
      const { data } = await createDataClient()
        .from('whatsapp_config')
        .select('provider')
        .eq('account_id', accountId)
        .maybeSingle();
      if (!cancelled) setProvider(data?.provider === 'waha' ? 'waha' : 'meta');
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  return provider;
}
