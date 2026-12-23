'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, History, Link2, Loader2, LogOut, RotateCcw, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/hooks/use-auth';
import { canManageWhatsAppConnection } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { SettingsPanelHead } from './settings-panel-head';
import { FormCardSkeleton } from '@/components/skeletons/page-skeletons';

// Session states WAHA reports, plus MISSING (no session by that name).
const STATUSES = [
  'WORKING',
  'SCAN_QR_CODE',
  'STARTING',
  'STOPPED',
  'FAILED',
  'MISSING',
  'PASSKEY_REQUIRED',
  'PASSKEY_CONFIRMATION_REQUIRED',
] as const;
type Status = (typeof STATUSES)[number];

interface WahaState {
  status: Status;
  phone: string | null;
  pushName: string | null;
  qr: string | null;
}

// While WAHA is starting or showing a QR, poll so the QR stays fresh
// and the page flips to "Connected" as soon as the phone is linked.
const POLL_STATUSES: Status[] = ['STARTING', 'SCAN_QR_CODE', 'PASSKEY_REQUIRED', 'PASSKEY_CONFIRMATION_REQUIRED'];
const POLL_MS = 4000;

/**
 * Settings -> WhatsApp -> WAHA. The WAHA server itself is set when the
 * site is deployed (docs/waha.md), so this screen has no server fields:
 * the owner links or unlinks the phone by QR, and admins see whether
 * it's connected. Agents and viewers never reach Settings -> WhatsApp.
 */
export function WahaConfig({
  providerSwitch,
  onSaved,
}: {
  providerSwitch?: ReactNode;
  /** Called after the phone link starts (the account now uses WAHA). */
  onSaved?: () => void;
}) {
  const t = useTranslations('Settings.waha');
  const tw = useTranslations('Settings.whatsapp');
  const { accountId, accountRole } = useAuth();
  const isOwner = accountRole ? canManageWhatsAppConnection(accountRole) : false;

  const [loading, setLoading] = useState(true);
  const [linking, setLinking] = useState(false);
  const [acting, setActing] = useState<'restart' | 'logout' | 'import' | null>(null);
  const [configured, setConfigured] = useState(false);
  const [serverReady, setServerReady] = useState<boolean | null>(null);
  const [state, setState] = useState<WahaState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/whatsapp/waha', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      setConfigured(Boolean(data.configured));
      setServerReady(typeof data.server_ready === 'boolean' ? data.server_ready : null);
      setState(data.state ?? null);
      setError(data.error ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!accountId) return;
    void load();
  }, [accountId, load]);

  const shouldPoll = isOwner && configured && !!state && POLL_STATUSES.includes(state.status);
  useEffect(() => {
    if (!shouldPoll) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [shouldPoll, load]);

  async function handleLink() {
    setLinking(true);
    setError(null);
    try {
      const res = await fetch('/api/whatsapp/waha', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      setConfigured(true);
      setState(data.state ?? null);
      toast.success(t('linkStarted'));
      onSaved?.();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      toast.error(t('linkFailed'), { description: message });
    } finally {
      setLinking(false);
    }
  }

  async function handleAction(action: 'restart' | 'logout') {
    setActing(action);
    try {
      const res = await fetch('/api/whatsapp/waha', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      setState(data.state ?? null);
      setError(null);
    } catch (e) {
      toast.error(t('actionFailed'), {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setActing(null);
    }
  }

  async function handleImport() {
    setActing('import');
    try {
      const res = await fetch('/api/whatsapp/waha/import', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || res.statusText);
      toast.success(t('importStarted'), { description: t('importStartedDesc') });
    } catch (e) {
      toast.error(t('importFailed'), {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setActing(null);
    }
  }

  const head = (
    <>
      <SettingsPanelHead title={tw('title')} description={tw('description')} />
      {providerSwitch}
    </>
  );

  if (loading) {
    return (
      <section className="animate-in fade-in-50 duration-200">
        {head}
        <FormCardSkeleton />
      </section>
    );
  }

  const status = state?.status;
  const connected = status === 'WORKING';
  const statusLabel = status && (STATUSES as readonly string[]).includes(status) ? t(`status.${status}`) : null;
  const cursor = 'cursor-pointer disabled:cursor-not-allowed';

  return (
    <section className="animate-in fade-in-50 duration-200">
      {head}
      <div className="max-w-2xl space-y-6">
        {isOwner && (
          <Alert className="bg-amber-950/40 border-amber-600/40">
            <div className="flex items-start gap-3">
              <AlertTriangle className="size-5 text-amber-400 mt-0.5 shrink-0" />
              <div className="flex-1">
                <AlertTitle className="text-amber-200 mb-1">{t('warningTitle')}</AlertTitle>
                <AlertDescription className="text-amber-100/80 text-sm">{t('warningBody')}</AlertDescription>
              </div>
            </div>
          </Alert>
        )}

        <Card data-testid="waha-connection">
          <CardHeader>
            <CardTitle className="text-foreground">{t('statusTitle')}</CardTitle>
            {!isOwner && (
              <CardDescription className="text-muted-foreground">{t('ownerOnly')}</CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {!configured ? (
              isOwner ? (
                serverReady === false ? (
                  <p className="text-sm text-muted-foreground">{t('serverNotReady')}</p>
                ) : (
                  <div className="space-y-3">
                    <p className="text-sm text-muted-foreground">{t('linkIntro')}</p>
                    <Button onClick={handleLink} disabled={linking} className={cursor}>
                      {linking ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
                      {linking ? t('linking') : t('linkPhone')}
                    </Button>
                    {error && <p className="text-xs text-red-400 break-words">{error}</p>}
                  </div>
                )
              ) : (
                <p className="text-sm text-muted-foreground">{t('notLinked')}</p>
              )
            ) : (
              <>
                <div className="flex items-center gap-2">
                  {connected ? (
                    <CheckCircle2 className="size-4 text-primary" />
                  ) : (
                    <XCircle className="size-4 text-red-500" />
                  )}
                  <span className="text-sm font-medium text-foreground">
                    {statusLabel ?? (isOwner ? t('unreachable', { error: error ?? '' }) : t('notConnected'))}
                  </span>
                </div>
                {connected && state?.phone && (
                  <p className="text-sm text-muted-foreground">
                    {t('linkedAs', { phone: state.phone })}
                    {state.pushName ? ` · ${state.pushName}` : ''}
                  </p>
                )}
                {isOwner && error && statusLabel && (
                  <p className="text-xs text-red-400 break-words">{t('unreachable', { error })}</p>
                )}
                {isOwner && status === 'SCAN_QR_CODE' && state?.qr && (
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-foreground">{t('scanTitle')}</p>
                    {/* eslint-disable-next-line @next/next/no-img-element -- data URL from WAHA */}
                    <img
                      src={state.qr}
                      alt={t('scanTitle')}
                      width={256}
                      height={256}
                      className="rounded-md bg-white p-2"
                    />
                    <p className="text-xs text-muted-foreground">{t('scanSteps')}</p>
                  </div>
                )}
                {isOwner && connected && (
                  <div className="space-y-2 rounded-md border border-border p-3">
                    <p className="text-xs text-muted-foreground">{t('importHint')}</p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleImport}
                      disabled={acting !== null}
                      className={cursor}
                    >
                      {acting === 'import' ? <Loader2 className="size-4 animate-spin" /> : <History className="size-4" />}
                      {t('importChats')}
                    </Button>
                  </div>
                )}
                {isOwner && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleAction('restart')}
                      disabled={acting !== null}
                      className={cursor}
                    >
                      {acting === 'restart' ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
                      {t('restart')}
                    </Button>
                    {connected && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleAction('logout')}
                        disabled={acting !== null}
                        className={cursor}
                      >
                        {acting === 'logout' ? <Loader2 className="size-4 animate-spin" /> : <LogOut className="size-4" />}
                        {t('logout')}
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
