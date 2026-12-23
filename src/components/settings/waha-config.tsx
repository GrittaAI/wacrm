'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import {
  CheckCircle2,
  History,
  Link2,
  Loader2,
  LogOut,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/hooks/use-auth';
import { canManageWhatsAppConnection } from '@/lib/auth/permissions';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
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
const POLL_STATUSES: Status[] = [
  'STARTING',
  'SCAN_QR_CODE',
  'PASSKEY_REQUIRED',
  'PASSKEY_CONFIRMATION_REQUIRED',
];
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
  autoLink = false,
}: {
  providerSwitch?: ReactNode;
  /**
   * Start linking as soon as the owner opens the screen, so the QR code
   * shows with no extra click. Only for an account with no WhatsApp
   * connection yet or one already on WAHA, so an owner looking at WAHA
   * never moves a working Cloud API number by accident.
   */
  autoLink?: boolean;
  /** Called after the phone link starts (the account now uses WAHA). */
  onSaved?: () => void;
}) {
  const t = useTranslations('Settings.waha');
  const tw = useTranslations('Settings.whatsapp');
  const { accountId, accountRole } = useAuth();
  const isOwner = accountRole
    ? canManageWhatsAppConnection(accountRole)
    : false;

  const [loading, setLoading] = useState(true);
  const [linking, setLinking] = useState(false);
  const [acting, setActing] = useState<'restart' | 'logout' | 'import' | null>(
    null
  );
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
      setServerReady(
        typeof data.server_ready === 'boolean' ? data.server_ready : null
      );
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

  // Link once on open when nothing is linked yet; a failure shows the
  // reason and a button to try again instead of retrying on its own.
  const autoLinked = useRef(false);
  useEffect(() => {
    if (
      !autoLink ||
      !isOwner ||
      loading ||
      configured ||
      serverReady === false ||
      autoLinked.current
    )
      return;
    autoLinked.current = true;
    void handleLink();
    // handleLink only reads state set before this runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLink, isOwner, loading, configured, serverReady]);

  const shouldPoll =
    isOwner && configured && !!state && POLL_STATUSES.includes(state.status);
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
      toast.success(t('importStarted'), {
        description: t('importStartedDesc'),
      });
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
  const statusLabel =
    status && (STATUSES as readonly string[]).includes(status)
      ? t(`status.${status}`)
      : null;
  const cursor = 'cursor-pointer disabled:cursor-not-allowed';

  return (
    <section className="animate-in fade-in-50 duration-200">
      {head}
      <div className="max-w-2xl space-y-6">
        <Card data-testid="waha-connection">
          <CardHeader>
            <CardTitle className="text-foreground">
              {t('statusTitle')}
            </CardTitle>
            {!isOwner && (
              <CardDescription className="text-muted-foreground">
                {t('ownerOnly')}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {!configured ? (
              isOwner ? (
                serverReady === false ? (
                  <p className="text-muted-foreground text-sm">
                    {t('serverNotReady')}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {autoLink && !error ? (
                      <QrPlaceholder label={t('scanTitle')} />
                    ) : (
                      <>
                        <p className="text-muted-foreground text-sm">
                          {t('linkIntro')}
                        </p>
                        <Button
                          onClick={handleLink}
                          disabled={linking}
                          className={cursor}
                        >
                          {linking ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Link2 className="size-4" />
                          )}
                          {linking ? t('linking') : t('linkPhone')}
                        </Button>
                      </>
                    )}
                    {error && (
                      <p className="text-xs break-words text-red-400">
                        {error}
                      </p>
                    )}
                  </div>
                )
              ) : (
                <p className="text-muted-foreground text-sm">
                  {t('notLinked')}
                </p>
              )
            ) : (
              <>
                <div className="flex items-center gap-2">
                  {connected ? (
                    <CheckCircle2 className="text-primary size-4" />
                  ) : (
                    <XCircle className="size-4 text-red-500" />
                  )}
                  <span className="text-foreground text-sm font-medium">
                    {statusLabel ??
                      (isOwner
                        ? t('unreachable', { error: error ?? '' })
                        : t('notConnected'))}
                  </span>
                </div>
                {connected && state?.phone && (
                  <p className="text-muted-foreground text-sm">
                    {t('linkedAs', { phone: state.phone })}
                    {state.pushName ? ` · ${state.pushName}` : ''}
                  </p>
                )}
                {isOwner && error && statusLabel && (
                  <p className="text-xs break-words text-red-400">
                    {t('unreachable', { error })}
                  </p>
                )}
                {isOwner &&
                  (status === 'STARTING' ||
                    (status === 'SCAN_QR_CODE' && !state?.qr)) && (
                    <QrPlaceholder label={t('scanTitle')} />
                  )}
                {isOwner && status === 'SCAN_QR_CODE' && state?.qr && (
                  <div className="space-y-2">
                    <p className="text-foreground text-sm font-medium">
                      {t('scanTitle')}
                    </p>
                    {/* eslint-disable-next-line @next/next/no-img-element -- data URL from WAHA */}
                    <img
                      src={state.qr}
                      alt={t('scanTitle')}
                      width={256}
                      height={256}
                      className="rounded-md bg-white p-2"
                    />
                    <p className="text-muted-foreground text-xs">
                      {t('scanSteps')}
                    </p>
                  </div>
                )}
                {isOwner && connected && (
                  <div className="border-border space-y-2 rounded-md border p-3">
                    <p className="text-muted-foreground text-xs">
                      {t('importHint')}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleImport}
                      disabled={acting !== null}
                      className={cursor}
                    >
                      {acting === 'import' ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <History className="size-4" />
                      )}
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
                      {acting === 'restart' ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <RotateCcw className="size-4" />
                      )}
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
                        {acting === 'logout' ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <LogOut className="size-4" />
                        )}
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

/** A QR-sized shimmer while the WhatsApp server prepares the code. */
function QrPlaceholder({ label }: { label: string }) {
  return (
    <div className="space-y-2" aria-busy="true">
      <p className="text-foreground text-sm font-medium">{label}</p>
      <Skeleton className="size-[272px] rounded-md" />
    </div>
  );
}
