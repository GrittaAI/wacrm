'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import type { AuthFailureCode } from '@/lib/auth/session-user';

/**
 * Message for an auth action failure (`{ ok: false, code }` from
 * src/lib/auth/actions.ts), from the `AuthErrors` namespace.
 */
export function useAuthErrorMessage(): (code: AuthFailureCode) => string {
  const t = useTranslations('AuthErrors');
  return useCallback((code: AuthFailureCode) => t(code), [t]);
}
