'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, History, Loader2, LogOut, RotateCcw, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { SettingsPanelHead } from './settings-panel-head';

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

const inputClass = 'bg-muted border-border text-foreground placeholder:text-muted-foreground';

export function WahaConfig({
  providerSwitch,
  onSaved,
}: {
  providerSwitch?: ReactNode;
  /** Called after a successful save (the account now uses WAHA). */
  onSaved?: () => void;
}) {
  const t = useTranslations('Settings.waha');
  const tw = useTranslations('Settings.whatsapp');
  const { accountId, canEditSettings } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState<'restart' | 'logout' | 'import' | null>(null);
  const [configured, setConfigured] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [session, setSession] = useState('default');
  const [webhookBase, setWebhookBase] = useState('');
  const [webhookUrl, setWebhookUrl] = useState<string | null>(null);
  const [state, setState] = useState<WahaState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const filledRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/whatsapp/waha', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      setConfigured(Boolean(data.configured));
      if (data.configured) {
        // Fill the form once; later polls only refresh the status.
        if (!filledRef.current) {
          setBaseUrl(data.base_url ?? '');
          setSession(data.session ?? 'default');
          setHasApiKey(Boolean(data.has_api_key));
          filledRef.current = true;
        }
        setState(data.state ?? null);
        setError(data.error ?? null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!accountId) return;
    filledRef.current = false;
    void load();
  }, [accountId, load]);

  const shouldPoll = configured && !!state && POLL_STATUSES.includes(state.status);
  useEffect(() => {
    if (!shouldPoll) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [shouldPoll, load]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/whatsapp/waha', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base_url: baseUrl,
          api_key: apiKey,
          session,
          webhook_base_url: webhookBase,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.statusText);
      setConfigured(true);
      setState(data.state ?? null);
      setWebhookUrl(data.webhook_url ?? null);
      if (apiKey) setHasApiKey(true);
      setApiKey('');
      toast.success(t('saved'));
      onSaved?.();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      toast.error(t('saveFailed'), { description: message });
    } finally {
      setSaving(false);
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
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-primary" />
        </div>
      </section>
    );
  }

  const status = state?.status;
  const connected = status === 'WORKING';
  const statusLabel = status && (STATUSES as readonly string[]).includes(status) ? t(`status.${status}`) : null;

  return (
    <section className="animate-in fade-in-50 duration-200">
      {head}
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Alert className="bg-amber-950/40 border-amber-600/40">
            <div className="flex items-start gap-3">
              <AlertTriangle className="size-5 text-amber-400 mt-0.5 shrink-0" />
              <div className="flex-1">
                <AlertTitle className="text-amber-200 mb-1">{t('warningTitle')}</AlertTitle>
                <AlertDescription className="text-amber-100/80 text-sm">{t('warningBody')}</AlertDescription>
              </div>
            </div>
          </Alert>

          <Card>
            <CardHeader>
              <CardTitle className="text-foreground">{t('serverTitle')}</CardTitle>
              <CardDescription className="text-muted-foreground">{t('serverDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="waha-base-url" className="text-muted-foreground">{t('baseUrl')}</Label>
                <Input
                  id="waha-base-url"
                  placeholder="http://localhost:3100"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  className={inputClass}
                />
                <p className="text-xs text-muted-foreground">{t('baseUrlHint')}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waha-api-key" className="text-muted-foreground">{t('apiKey')}</Label>
                <Input
                  id="waha-api-key"
                  type="password"
                  autoComplete="off"
                  placeholder={hasApiKey ? '••••••••••••••••' : 'WAHA_API_KEY'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className={inputClass}
                />
                <p className="text-xs text-muted-foreground">
                  {t('apiKeyHint')} {hasApiKey ? t('apiKeyKeepHint') : null}
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waha-session" className="text-muted-foreground">{t('session')}</Label>
                <Input
                  id="waha-session"
                  value={session}
                  onChange={(e) => setSession(e.target.value)}
                  className={inputClass}
                />
                <p className="text-xs text-muted-foreground">{t('sessionHint')}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waha-webhook-base" className="text-muted-foreground">{t('webhookBase')}</Label>
                <Input
                  id="waha-webhook-base"
                  placeholder="http://host.docker.internal:3001"
                  value={webhookBase}
                  onChange={(e) => setWebhookBase(e.target.value)}
                  className={inputClass}
                />
                <p className="text-xs text-muted-foreground">{t('webhookBaseHint')}</p>
              </div>
              <Button
                onClick={handleSave}
                disabled={saving || !canEditSettings || !baseUrl.trim()}
              >
                {saving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {t('saving')}
                  </>
                ) : (
                  t('save')
                )}
              </Button>
              {webhookUrl && (
                <p className="text-xs text-muted-foreground break-all">
                  {t('webhookUrl')}: <code>{webhookUrl}</code>
                </p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-foreground">{t('statusTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {!configured ? (
                <p className="text-sm text-muted-foreground">{t('notConfigured')}</p>
              ) : (
                <>
                  <div className="flex items-center gap-2">
                    {connected ? (
                      <CheckCircle2 className="size-4 text-primary" />
                    ) : (
                      <XCircle className="size-4 text-red-500" />
                    )}
                    <span className="text-sm font-medium text-foreground">
                      {statusLabel ?? t('unreachable', { error: error ?? '' })}
                    </span>
                  </div>
                  {connected && state?.phone && (
                    <p className="text-sm text-muted-foreground">
                      {t('linkedAs', { phone: state.phone })}
                      {state.pushName ? ` · ${state.pushName}` : ''}
                    </p>
                  )}
                  {error && statusLabel && (
                    <p className="text-xs text-red-400 break-words">{t('unreachable', { error })}</p>
                  )}
                  {status === 'SCAN_QR_CODE' && state?.qr && (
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
                  {canEditSettings && connected && (
                    <div className="space-y-2 rounded-md border border-border p-3">
                      <p className="text-xs text-muted-foreground">{t('importHint')}</p>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleImport}
                        disabled={acting !== null}
                      >
                        {acting === 'import' ? <Loader2 className="size-4 animate-spin" /> : <History className="size-4" />}
                        {t('importChats')}
                      </Button>
                    </div>
                  )}
                  {canEditSettings && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleAction('restart')}
                        disabled={acting !== null}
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
      </div>
    </section>
  );
}
