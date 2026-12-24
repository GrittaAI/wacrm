"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ChevronRight, Plus, RefreshCw, Search, Users } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { Input } from "@/components/ui/input";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useIdleRefresh } from "@/hooks/use-idle-refresh";
import { useCoachingSettings } from "@/hooks/use-coaching-settings";
import { loadClientRows } from "@/lib/coaching/load-client-rows";
import { statusCounts, type ClientRow } from "@/lib/coaching/client-list";
import type { ClientStatus } from "@/lib/coaching/types";
import { CheckinStrip, StatusBadge } from "@/components/coaching/status-badge";
import { formatDay, formatWhen, signedKg, useReasonText } from "@/components/coaching/format";
import { ContactPickerDialog, type ContactHit } from "@/components/coaching/contact-picker-dialog";
import { MakeClientSheet } from "@/components/coaching/make-client-sheet";
import { cn } from "@/lib/utils";

type Filter = "current" | Exclude<ClientStatus, "on_track">;
/** The client list reloads every two minutes while in use. */
const CLIENTS_REFRESH = { everyMs: 120_000 };
const FILTERS: Filter[] = ["current", "waiting", "at_risk", "missed", "ending_soon", "new", "paused", "ended"];

export default function ClientsPage() {
  const t = useTranslations("Coaching.clients");
  const tc = useTranslations("Coaching.common");
  const tGate = useTranslations("GatedButton");
  const locale = useLocale();
  const router = useRouter();
  const { accountId } = useAuth();
  const canAct = useCan("send-messages");
  const { settings, loaded } = useCoachingSettings();
  const reasonText = useReasonText();

  const [rows, setRows] = useState<ClientRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [filter, setFilter] = useState<Filter>("current");
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  const [newClient, setNewClient] = useState<ContactHit | null>(null);

  const load = useCallback(async () => {
    if (!accountId || !loaded) return;
    const at = new Date();
    try {
      setRows(await loadClientRows(createDataClient(), settings, at));
      setFailed(false);
    } catch {
      setFailed(true);
    }
    setNow(at);
  }, [accountId, loaded, settings]);

  useEffect(() => {
    // Fetches, then sets state when the data arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  // Every two minutes while the page is in use; nothing while it sits
  // idle or hidden (owner's rule: no always-on database).
  useIdleRefresh(!!accountId && loaded, load, CLIENTS_REFRESH);

  const counts = useMemo(() => (rows ? statusCounts(rows) : null), [rows]);
  const shown = useMemo(() => {
    if (!rows) return [];
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "current" ? r.status === "ended" : r.status !== filter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.client.contact?.phone ?? "").includes(q) ||
        r.client.package_name.toLowerCase().includes(q)
      );
    });
  }, [rows, filter, query]);
  const clientContactIds = useMemo(() => new Set((rows ?? []).map((r) => r.client.contact_id)), [rows]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <GatedButton
          canAct={canAct}
          gateReason={tGate("reasons.sendMessages")}
          onClick={() => setPicking(true)}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <Plus className="size-4" />
          {t("add")}
        </GatedButton>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="tablist" aria-label={t("filterLabel")} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 max-md:gap-2 max-md:scrollbar-none max-sm:-mx-4 max-sm:px-4">
          {FILTERS.map((f) => {
            const count = counts ? counts[f] : 0;
            if (counts && count === 0 && f !== "current" && f !== filter) return null;
            const active = filter === f;
            return (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f)}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors max-md:h-11 max-md:px-4 max-md:text-sm",
                  active
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {t(`filters.${f}`)}
                {counts && <span className="tabular-nums text-muted-foreground">{count}</span>}
              </button>
            );
          })}
        </div>
        <div className="relative w-full lg:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("search")} aria-label={t("search")} className="pl-8" />
        </div>
      </div>

      {failed && !rows && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-10 text-center">
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="size-4" />
            {tc("tryAgain")}
          </Button>
        </div>
      )}

      {!rows && !failed && (
        <div className="space-y-2" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-16 skeleton-shimmer rounded-xl border border-border" />
          ))}
        </div>
      )}

      {rows && rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-card/50 px-6 py-12 text-center">
          <Users className="size-8 text-muted-foreground" aria-hidden />
          <p className="font-medium text-foreground">{t("emptyTitle")}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{t("emptyBody")}</p>
        </div>
      )}

      {rows && rows.length > 0 && shown.length === 0 && (
        <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">{t("noMatch")}</p>
      )}

      {shown.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] gap-4 border-b border-border bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground lg:grid">
            <span>{t("col.client")}</span>
            <span>{t("col.status")}</span>
            <span>{t("col.checkins")}</span>
            <span>{t("col.weight")}</span>
            <span>{t("col.meals")}</span>
            <span>{t("col.next")}</span>
            <span className="w-20" />
          </div>
          <ul className="divide-y divide-border">
            {shown.map((row) => {
              const tz = row.client.timezone ?? settings.timezone;
              const started = row.week > 0;
              return (
                <li key={row.client.id} data-tap-surface className="group relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/40 lg:grid-cols-[minmax(0,2.2fr)_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto]">
                  <div className="flex min-w-0 items-center gap-3">
                    <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
                      {(row.name.charAt(0) || "?").toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <Link
                        href={`/clients/${row.client.id}`}
                        data-tap-cover
                        className="block truncate text-sm font-semibold text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary"
                      >
                        {row.name}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">
                        {row.client.package_name} ·{" "}
                        {started
                          ? t("weekOf", { week: row.week, total: row.client.length_weeks })
                          : t("notStarted", { date: formatDay(row.client.start_date, locale, false) })}
                      </p>
                    </div>
                  </div>
                  <div className="col-start-1 flex min-w-0 flex-wrap items-center gap-2 lg:col-start-auto">
                    <StatusBadge status={row.status} />
                    <span className="truncate text-xs text-muted-foreground">{reasonText(row, now)}</span>
                  </div>
                  <div className="hidden lg:block">
                    <CheckinStrip checkins={row.checkins} />
                  </div>
                  <div className="hidden text-sm tabular-nums lg:block">
                    {row.latestWeightKg !== null ? (
                      <>
                        <span className="text-foreground">{tc("kg", { value: row.latestWeightKg.toLocaleString(locale) })}</span>
                        {row.weightChangeKg !== null && (
                          <span className={cn("block text-xs", row.weightChangeKg <= 0 ? "text-emerald-600 night:text-emerald-400" : "text-muted-foreground")}>
                            {t("weightChange", { change: signedKg(row.weightChangeKg, locale) })}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">{t("none")}</span>
                    )}
                  </div>
                  <div className="hidden text-sm tabular-nums text-foreground lg:block">
                    {t("mealsLogged", { count: row.mealsLast7Days })}
                  </div>
                  <div className="hidden text-sm text-muted-foreground lg:block">
                    {row.nextCheckin ? formatWhen(row.nextCheckin, locale, tz) : t("none")}
                  </div>
                  <div className="relative z-10 col-start-2 row-span-2 row-start-1 flex w-20 items-center justify-end lg:col-start-auto lg:row-span-1 lg:row-start-auto">
                    {row.toReview ? (
                      <Link
                        href={`/check-ins?open=${row.toReview.id}`}
                        className={cn(buttonVariants({ size: "sm" }), "bg-primary text-primary-foreground hover:bg-primary/90")}
                      >
                        {t("review")}
                      </Link>
                    ) : (
                      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <ContactPickerDialog
        open={picking}
        onOpenChange={setPicking}
        title={t("pickTitle")}
        description={t("pickDescription")}
        actionLabel={t("pick")}
        disabledIds={clientContactIds}
        disabledLabel={t("alreadyClient")}
        onPick={(contact) => {
          setPicking(false);
          setNewClient(contact);
        }}
      />
      <MakeClientSheet
        contact={newClient}
        onOpenChange={(open) => !open && setNewClient(null)}
        onDone={(clientId) => {
          setNewClient(null);
          router.push(`/clients/${clientId}`);
        }}
      />
    </div>
  );
}
