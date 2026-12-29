"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Check, Copy, ExternalLink, Loader2, RefreshCw, Sheet as SheetIcon, TriangleAlert, Unplug } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { createDataClient } from "@/lib/data/client";
import { stageLabel } from "@/lib/coaching/enquiry-stages";
import { opportunityBoardName, orderBoards } from "@/lib/pipelines/boards";
import { SHEET_ERRORS, SHEET_FIELDS, type LeadSheetView, type SheetField, type SheetPreview } from "@/lib/lead-sheets/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

interface Board {
  id: string;
  name: string;
  created_at: string;
  is_enquiries: boolean | null;
}
interface Stage {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
  stage_key: string | null;
}

const SELECT =
  "h-9 w-full cursor-pointer rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60 max-md:h-11 max-md:text-base";
const WARNING =
  "flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground";

/** The country a number without a code is most likely from, by the account's currency. */
const COUNTRY_BY_CURRENCY: Record<string, string> = { INR: "91", USD: "1", GBP: "44", AUD: "61", BRL: "55", KRW: "82" };

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error || "");
  return data;
}

/**
 * Settings › Deals & currency › Leads from Google Sheets (migration 081):
 * connect any sheet shared with our address or open to anyone with the
 * link, choose its columns and the board its rows go to. Owners and
 * admins only; the routes check again.
 */
export function LeadSheetsCard() {
  const t = useTranslations("LeadSheets");
  const tEnquiries = useTranslations("Coaching.enquiries");
  const tStages = useTranslations("Coaching.enquiries.stages");
  const { accountId, canEditSettings, defaultCurrency } = useAuth();
  const [email, setEmail] = useState<string | null>(null);
  const [sheets, setSheets] = useState<LeadSheetView[] | null>(null);
  const [boards, setBoards] = useState<Board[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!accountId || !canEditSettings) return;
    let live = true;
    const db = createDataClient();
    Promise.all([
      call<{ email: string | null; sheets: LeadSheetView[] }>("/api/lead-sheets"),
      db.from("pipelines").select("id, name, created_at, is_enquiries").eq("account_id", accountId),
      db.from("pipeline_stages").select("id, pipeline_id, name, position, stage_key").order("position"),
    ])
      .then(([res, b, s]) => {
        if (!live) return;
        if (b.error || s.error) throw new Error("boards");
        const { opportunity, others } = orderBoards((b.data ?? []) as Board[]);
        setBoards(opportunity ? [opportunity, ...others] : others);
        setStages((s.data ?? []) as Stage[]);
        setEmail(res.email);
        setSheets(res.sheets);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [accountId, canEditSettings]);

  const boardName = useCallback(
    (b: Board) => (b.is_enquiries ? opportunityBoardName(b.name, tEnquiries("title")) : b.name),
    [tEnquiries],
  );
  const stageName = useCallback(
    (s: Stage) => stageLabel(s as Parameters<typeof stageLabel>[0], (key) => tStages(key)),
    [tStages],
  );

  if (!canEditSettings) return null;
  const pick = { boards, stages, boardName, stageName };

  return (
    <Card className="mt-6" data-testid="lead-sheets-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <SheetIcon className="size-4 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription className="text-muted-foreground">{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {failed ? (
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
        ) : !sheets ? (
          <div className="space-y-3" aria-hidden>
            <Skeleton className="h-16 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-32 rounded-lg" />
          </div>
        ) : (
          <>
            {sheets.map((s) => (
              <ConnectedSheet key={s.id} sheet={s} pick={pick} onSheets={setSheets} />
            ))}
            <AddSheet
              email={email}
              first={sheets.length === 0}
              countryCode={COUNTRY_BY_CURRENCY[defaultCurrency] ?? ""}
              pick={pick}
              onSheets={setSheets}
            />
            <LeadsOnlySwitch />
          </>
        )}
      </CardContent>
    </Card>
  );
}

interface Pick {
  boards: Board[];
  stages: Stage[];
  boardName: (b: Board) => string;
  stageName: (s: Stage) => string;
}

function BoardAndStage({
  pick,
  boardId,
  stageId,
  disabled,
  onChange,
}: {
  pick: Pick;
  boardId: string;
  stageId: string;
  disabled?: boolean;
  onChange: (boardId: string, stageId: string) => void;
}) {
  const t = useTranslations("LeadSheets");
  const inBoard = pick.stages.filter((s) => s.pipeline_id === boardId);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1.5 text-sm text-muted-foreground">
        {t("board")}
        <select
          className={SELECT}
          value={boardId}
          disabled={disabled}
          data-testid="sheet-board"
          onChange={(e) => onChange(e.target.value, pick.stages.find((s) => s.pipeline_id === e.target.value)?.id ?? "")}
        >
          {!pick.boards.some((b) => b.id === boardId) && <option value="">{t("choose")}</option>}
          {pick.boards.map((b) => (
            <option key={b.id} value={b.id}>
              {pick.boardName(b)}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1.5 text-sm text-muted-foreground">
        {t("stage")}
        <select className={SELECT} value={stageId} disabled={disabled} data-testid="sheet-stage" onChange={(e) => onChange(boardId, e.target.value)}>
          {!inBoard.some((s) => s.id === stageId) && <option value="">{t("choose")}</option>}
          {inBoard.map((s) => (
            <option key={s.id} value={s.id}>
              {pick.stageName(s)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function ConnectedSheet({ sheet, pick, onSheets }: { sheet: LeadSheetView; pick: Pick; onSheets: (s: LeadSheetView[]) => void }) {
  const t = useTranslations("LeadSheets");
  const format = useFormatter();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  async function run(method: "PATCH" | "DELETE", body: unknown, done: (added: number) => string) {
    setBusy(true);
    try {
      const res = await call<{ sheets: LeadSheetView[]; added?: number }>(`/api/lead-sheets/${sheet.id}`, method, body);
      toast.success(done(res.added ?? 0));
      onSheets(res.sheets);
    } catch (err) {
      toast.error((err instanceof Error && err.message) || t("saveFailed"));
      // What the check just learned about the sheet (its error) shows too.
      void call<{ sheets: LeadSheetView[] }>("/api/lead-sheets").then((r) => onSheets(r.sheets)).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }
  const save = (pipeline_id: string, stage_id: string) => {
    if (stage_id) void run("PATCH", { pipeline_id, stage_id }, () => t("saved"));
  };

  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid="lead-sheet">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <a
            href={sheet.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex max-w-full items-center gap-1.5 text-sm font-semibold text-foreground hover:underline max-md:min-h-11"
          >
            <span className="truncate">{sheet.title || t("untitled")}</span>
            <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </a>
          <p className="text-xs text-muted-foreground" data-testid="lead-sheet-status">
            {t("added", { count: sheet.added })}
            {sheet.last_synced_at &&
              ` · ${t("lastNew", { time: format.dateTime(new Date(sheet.last_synced_at), { dateStyle: "medium", timeStyle: "short" }) })}`}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={busy} className="max-md:h-11" data-testid="lead-sheet-check"
            onClick={() => void run("PATCH", {}, (n) => (n ? t("addedNow", { count: n }) : t("nothingNew")))}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            {t("checkNow")}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} className="max-md:h-11" data-testid="lead-sheet-remove" onClick={() => setConfirm(true)}>
            <Unplug className="size-3.5" />
            {t("disconnect")}
          </Button>
        </div>
      </div>

      {sheet.error && (
        <div role="alert" className={WARNING} data-testid="lead-sheet-error">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 night:text-amber-400" aria-hidden />
          <span>{t(`errors.${SHEET_ERRORS.includes(sheet.error) ? sheet.error : "unavailable"}`)}</span>
        </div>
      )}
      {sheet.access === "link" && !sheet.error && <p className="text-xs text-muted-foreground">{t("openLinkWarning")}</p>}

      <BoardAndStage pick={pick} boardId={sheet.pipeline_id ?? ""} stageId={sheet.stage_id ?? ""} disabled={busy} onChange={save} />

      {sheet.bad_count > 0 && (
        <div className={WARNING} data-testid="lead-sheet-bad">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 night:text-amber-400" aria-hidden />
          <div className="min-w-0">
            <p>{t("badRows", { count: sheet.bad_count })}</p>
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {sheet.bad_rows.map((r) => (
                <li key={r.row} className="break-words">
                  {t("badRow", { row: r.row, name: r.name ?? t("noName"), phone: r.phone ?? t("noPhone") })}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {confirm && (
        <div className={`${WARNING} flex-wrap items-center justify-between`}>
          <p className="text-xs">{t("disconnectConfirm")}</p>
          <span className="flex gap-2">
            <Button size="sm" variant="destructive" disabled={busy} className="max-md:h-11" data-testid="lead-sheet-remove-yes" onClick={() => void run("DELETE", undefined, () => t("disconnected"))}>
              {t("disconnect")}
            </Button>
            <Button size="sm" variant="ghost" className="max-md:h-11" onClick={() => setConfirm(false)}>
              {t("cancel")}
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}

function AddSheet({
  email,
  first,
  countryCode,
  pick,
  onSheets,
}: {
  email: string | null;
  first: boolean;
  countryCode: string;
  pick: Pick;
  onSheets: (s: LeadSheetView[]) => void;
}) {
  const t = useTranslations("LeadSheets");
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const [columns, setColumns] = useState<Partial<Record<SheetField, string>>>({});
  const [cc, setCc] = useState(countryCode);
  const [boardId, setBoardId] = useState("");
  const [stageId, setStageId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const firstBoard = pick.boards[0]?.id ?? "";
  const board = boardId || firstBoard;
  const stage = stageId || (pick.stages.find((s) => s.pipeline_id === board)?.id ?? "");
  const ccValid = cc === "" || /^[1-9]\d{0,3}$/.test(cc);
  // A heading serves one purpose, so choosing it here frees it elsewhere.
  const setColumn = (field: SheetField, heading: string) =>
    setColumns((c) => {
      const next = Object.fromEntries(Object.entries(c).filter(([, h]) => h !== heading)) as typeof c;
      if (heading) next[field] = heading;
      else delete next[field];
      return next;
    });
  const headings = useMemo(() => [...new Set((preview?.headings ?? []).filter(Boolean))], [preview]);

  async function read() {
    setBusy(true);
    setError(null);
    try {
      const p = await call<SheetPreview>("/api/lead-sheets/preview", "POST", { url });
      setPreview(p);
      setColumns(p.columns);
    } catch (err) {
      setPreview(null);
      setError((err instanceof Error && err.message) || t("errors.unavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const res = await call<{ added: number; sheets: LeadSheetView[] }>("/api/lead-sheets", "POST", {
        url,
        columns,
        pipeline_id: board,
        stage_id: stage,
        default_country_code: cc,
      });
      onSheets(res.sheets);
      setPreview(null);
      setUrl("");
      toast.success(t("connected", { count: res.added }));
    } catch (err) {
      setError((err instanceof Error && err.message) || t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void (preview ? connect() : read());
      }}
    >
      <p className="text-sm font-semibold text-foreground">{first ? t("connectFirst") : t("connectAnother")}</p>
      {email ? (
        <div className="space-y-1.5 text-sm text-muted-foreground">
          <p>{t("shareWith")}</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-muted px-2.5 py-2 text-xs text-foreground" data-testid="sheet-email">
              {email}
            </code>
            <Button type="button" variant="outline" size="sm" className="max-md:h-11" onClick={() => void copy()}>
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? t("copied") : t("copy")}
            </Button>
          </div>
          <p className="text-xs">{t("orOpenLink")}</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("openLinkOnly")}</p>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="sheet-url" className="text-muted-foreground">
          {t("link")}
        </Label>
        <div className="flex gap-2 max-md:flex-col">
          <Input
            id="sheet-url"
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setPreview(null);
              setError(null);
            }}
            placeholder="https://docs.google.com/spreadsheets/d/..."
            className="border-border bg-muted text-foreground max-md:h-11"
            data-testid="sheet-url"
          />
          {!preview && (
            <Button type="submit" disabled={busy || !url.trim()} className="max-md:h-11" data-testid="sheet-read">
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t("read")}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t("linkHelp")}</p>
      </div>
      {error && (
        <div role="alert" className={WARNING} data-testid="sheet-problem">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 night:text-amber-400" aria-hidden />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {preview && (
        <div className="space-y-4 rounded-lg border border-border p-3" data-testid="sheet-preview">
          <p className="text-sm text-foreground">{t("found", { title: preview.title || t("untitled"), count: preview.rows })}</p>
          {preview.access === "link" && (
            <div className={WARNING}>
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 night:text-amber-400" aria-hidden />
              <span>{t("openLinkWarning")}</span>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {SHEET_FIELDS.map((f) => (
              <label key={f} className="grid gap-1.5 text-sm text-muted-foreground">
                {t(`fields.${f}`)}
                <select className={SELECT} value={columns[f] ?? ""} onChange={(e) => setColumn(f, e.target.value)} data-testid={`sheet-column-${f}`}>
                  <option value="">{f === "phone" ? t("choose") : t("notInSheet")}</option>
                  {headings.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label className="grid content-start gap-1.5 text-sm text-muted-foreground">
              {t("countryCode")}
              <span className="flex items-center gap-1.5">
                +
                <Input
                  inputMode="numeric"
                  value={cc}
                  onChange={(e) => setCc(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  className="w-24 border-border bg-muted text-foreground max-md:h-11"
                  data-testid="sheet-country-code"
                />
              </span>
            </label>
          </div>
          <p className="text-xs text-muted-foreground">{t("otherColumns")}</p>
          <BoardAndStage
            pick={pick}
            boardId={board}
            stageId={stage}
            onChange={(b, s) => {
              setBoardId(b);
              setStageId(s);
            }}
          />
          <Button type="submit" disabled={busy || !columns.phone || !board || !stage || !ccValid} className="max-md:h-11" data-testid="sheet-connect">
            {busy && <Loader2 className="size-4 animate-spin" />}
            {t("connect", { count: preview.rows })}
          </Button>
        </div>
      )}
    </form>
  );
}

/** The account-wide switch (accounts.leads_only). The owner's alone: the database refuses anyone else. */
function LeadsOnlySwitch() {
  const t = useTranslations("LeadSheets.leadsOnly");
  const { accountId, isOwner, leadsOnly, refreshProfile } = useAuth();
  const [saving, setSaving] = useState(false);

  async function change(on: boolean) {
    if (!accountId) return;
    setSaving(true);
    const { data, error } = await createDataClient().from("accounts").update({ leads_only: on }).eq("id", accountId).select("id");
    if (error || !data?.length) toast.error(t("failed"));
    else {
      await refreshProfile();
      toast.success(on ? t("on") : t("off"));
    }
    setSaving(false);
  }

  return (
    <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
      <div className="min-w-0 space-y-1">
        <Label htmlFor="leads-only" className="text-foreground">
          {t("label")}
        </Label>
        <p className="text-xs text-muted-foreground">{t("help")}</p>
        {!isOwner && <p className="text-xs text-muted-foreground">{t("ownerOnly")}</p>}
      </div>
      <Switch id="leads-only" checked={leadsOnly} disabled={!isOwner || saving} onCheckedChange={(v) => void change(v)} data-testid="leads-only" />
    </div>
  );
}
