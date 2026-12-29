'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Download, Loader2, Lock } from 'lucide-react';
import { useTranslations, useFormatter } from 'next-intl';
import { toast } from 'sonner';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RowsSkeleton } from '@/components/skeletons/page-skeletons';
import { SettingsPanelHead } from './settings-panel-head';
import {
  ACTIVITY_ACTIONS,
  ACTIVITY_CATEGORIES,
  changeList,
  fieldLabel,
  type ActivityEntry,
} from '@/lib/audit/activity';

interface Member {
  user_id: string;
  full_name: string | null;
}

interface Filters {
  actor: string;
  category: string;
  action: string;
  q: string;
  from: string;
  to: string;
}

const EMPTY: Filters = { actor: '', category: '', action: '', q: '', from: '', to: '' };

const selectClass =
  'h-9 cursor-pointer rounded-md border border-border bg-muted px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function toParams(f: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

/**
 * Settings -> Activity log. Every change people make in the account,
 * who made it, when, and what it was before and after. The owner sees
 * everything and can download it; admins see all but the owner-only
 * entries (WhatsApp, AI key, API keys, account, refused attempts).
 */
export function ActivityLog() {
  const t = useTranslations('Settings.activity');
  const format = useFormatter();
  const { accountId } = useAuth();

  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [canExport, setCanExport] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async (f: Filters, before?: string) => {
    const res = await fetch(`/api/account/activity?${toParams(f, before ? { before } : {})}`, {
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data as { entries: ActivityEntry[]; next_before: string | null; can_export: boolean };
  }, []);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    load(applied)
      .then((data) => {
        if (cancelled) return;
        setEntries(data.entries);
        setNextBefore(data.next_before);
        setCanExport(data.can_export);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [accountId, applied, load]);

  useEffect(() => {
    if (!accountId) return;
    fetch('/api/account/members', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setMembers(Array.isArray(d?.members) ? d.members : []))
      .catch(() => setMembers([]));
  }, [accountId]);

  async function loadMore() {
    if (!nextBefore) return;
    setLoadingMore(true);
    try {
      const data = await load(applied, nextBefore);
      setEntries((prev) => [...prev, ...data.entries]);
      setNextBefore(data.next_before);
    } catch (e) {
      toast.error(t('loadFailed'), { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoadingMore(false);
    }
  }

  async function download() {
    setExporting(true);
    try {
      const res = await fetch(`/api/account/activity?${toParams(applied, { format: 'csv' })}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || res.statusText);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `activity-log-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(t('exportFailed'), { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setExporting(false);
    }
  }

  const actionText = useCallback(
    (a: string) => ((ACTIVITY_ACTIONS as readonly string[]).includes(a) ? t(`actions.${a}`) : a),
    [t],
  );
  const categoryText = useCallback(
    (c: string) => ((ACTIVITY_CATEGORIES as readonly string[]).includes(c) ? t(`categories.${c}`) : c),
    [t],
  );

  const dirty = useMemo(() => JSON.stringify(filters) !== JSON.stringify(applied), [filters, applied]);

  return (
    <section className="animate-in fade-in-50 duration-200" data-testid="activity-log">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          canExport ? (
            <Button variant="outline" onClick={download} disabled={exporting} className="cursor-pointer">
              {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              {t('download')}
            </Button>
          ) : null
        }
      />

      <form
        className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(filters);
        }}
      >
        <select
          aria-label={t('filterPerson')}
          className={selectClass}
          value={filters.actor}
          onChange={(e) => setFilters({ ...filters, actor: e.target.value })}
        >
          <option value="">{t('anyone')}</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.full_name ?? m.user_id}
            </option>
          ))}
        </select>
        <select
          aria-label={t('filterArea')}
          className={selectClass}
          value={filters.category}
          onChange={(e) => setFilters({ ...filters, category: e.target.value })}
        >
          <option value="">{t('anyArea')}</option>
          {ACTIVITY_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {categoryText(c)}
            </option>
          ))}
        </select>
        <select
          aria-label={t('filterAction')}
          className={selectClass}
          value={filters.action}
          onChange={(e) => setFilters({ ...filters, action: e.target.value })}
        >
          <option value="">{t('anyAction')}</option>
          {ACTIVITY_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {actionText(a)}
            </option>
          ))}
        </select>
        <Input
          aria-label={t('filterRecord')}
          placeholder={t('filterRecord')}
          value={filters.q}
          maxLength={100}
          onChange={(e) => setFilters({ ...filters, q: e.target.value })}
          className="h-9 bg-muted"
        />
        <div className="flex items-center gap-2">
          <Input
            type="date"
            aria-label={t('from')}
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
            className="h-9 cursor-pointer bg-muted"
          />
          <span className="text-xs text-muted-foreground">–</span>
          <Input
            type="date"
            aria-label={t('to')}
            value={filters.to}
            onChange={(e) => setFilters({ ...filters, to: e.target.value })}
            className="h-9 cursor-pointer bg-muted"
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={!dirty} className="cursor-pointer">
            {t('apply')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="cursor-pointer"
            onClick={() => {
              setFilters(EMPTY);
              setApplied(EMPTY);
            }}
          >
            {t('clear')}
          </Button>
        </div>
      </form>

      {loading ? (
        <RowsSkeleton rows={8} />
      ) : error ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-red-400">{error}</p>
      ) : entries.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          {t('empty')}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {entries.map((e) => {
              const id = String(e.id);
              const changes = changeList(e.changes);
              const expanded = open === id;
              const who =
                e.actor_name ??
                (e.actor_user_id
                  ? t('formerMember')
                  : e.actor_kind === 'automation'
                    ? t('automationActor', { name: e.actor_label || '' })
                    : e.actor_kind === 'ai'
                      ? t('aiActor')
                      : e.actor_kind === 'website_form'
                        ? t('websiteFormActor')
                      : e.actor_kind === 'google_sheet'
                        ? t('googleSheetActor')
                      : t('system'));
              return (
                <li key={id} data-testid="activity-entry">
                  <button
                    type="button"
                    onClick={() => setOpen(expanded ? null : id)}
                    aria-expanded={expanded}
                    className="flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left hover:bg-muted/50"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-foreground">
                        <span className="font-medium">{who}</span>
                        {e.actor_role ? (
                          <span className="text-muted-foreground"> · {t(`roles.${e.actor_role}`)}</span>
                        ) : null}
                        <span className="text-muted-foreground"> {actionText(e.action).toLowerCase()} </span>
                        {e.action !== 'signed_in' && e.action !== 'access_denied' ? (
                          <span className="font-medium">
                            {e.record_label || categoryText(e.category)}
                          </span>
                        ) : null}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {categoryText(e.category)} ·{' '}
                        {format.dateTime(new Date(e.occurred_at), {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                        {e.owner_only ? (
                          <span className="ml-2 inline-flex items-center gap-1" title={t('ownerOnly')}>
                            <Lock className="size-3" />
                            {t('ownerOnly')}
                          </span>
                        ) : null}
                      </p>
                    </div>
                    {changes.length > 0 || e.ip ? (
                      <ChevronDown
                        className={`mt-1 size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
                      />
                    ) : null}
                  </button>
                  {expanded && (changes.length > 0 || e.ip) ? (
                    <div className="space-y-2 px-4 pb-3">
                      {changes.length > 0 ? (
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-left text-muted-foreground">
                              <th className="py-1 pr-3 font-medium">{t('field')}</th>
                              <th className="py-1 pr-3 font-medium">{t('before')}</th>
                              <th className="py-1 font-medium">{t('after')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {changes.map(([f, before, after]) => (
                              <tr key={f} className="align-top">
                                <td className="py-1 pr-3 text-muted-foreground">{fieldLabel(f)}</td>
                                <td className="max-w-[16rem] break-words py-1 pr-3 text-foreground/80">
                                  {before || '—'}
                                </td>
                                <td className="max-w-[16rem] break-words py-1 text-foreground">{after || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : null}
                      {e.ip || e.user_agent ? (
                        <p className="text-xs text-muted-foreground break-words">
                          {t('device', { ip: e.ip ?? '—', device: e.user_agent ?? '—' })}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {nextBefore ? (
            <div className="mt-3 flex justify-center">
              <Button variant="outline" onClick={loadMore} disabled={loadingMore} className="cursor-pointer">
                {loadingMore ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('loadMore')}
              </Button>
            </div>
          ) : null}
        </>
      )}
      <p className="mt-4 text-xs text-muted-foreground">{t('retention')}</p>
    </section>
  );
}
