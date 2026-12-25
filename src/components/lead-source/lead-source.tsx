"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Loader2, Pencil, Search, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { createDataClient } from "@/lib/data/client";
import {
  detailSummary,
  handEdit,
  isLeadSource,
  LEAD_SOURCES,
  NOTE_MAX,
  PICKABLE_LEAD_SOURCES,
  SOURCE_TONE,
  type LeadSource,
  type LeadSourceDetail,
  type LeadSourceFilter,
} from "@/lib/lead-source/sources";
import { cn } from "@/lib/utils";

/**
 * The lead source chip (designs: 11px semibold pill, green WhatsApp,
 * blue Meta, amber website, violet referral, grey otherwise).
 */
export function LeadSourceChip({
  source,
  detail,
  className,
}: {
  source: string | null | undefined;
  detail?: LeadSourceDetail | null;
  className?: string;
}) {
  const t = useTranslations("LeadSource");
  if (!isLeadSource(source)) return null;
  const summary = detailSummary(source, detail);
  const name = t(`sources.${source}`);
  return (
    <span
      data-lead-source={source}
      title={summary ? `${t("label")}: ${name} · ${summary}` : `${t("label")}: ${name}`}
      className={cn(
        "inline-flex max-w-full items-center truncate rounded-full px-2 py-0.5 text-[11px] font-semibold leading-4",
        SOURCE_TONE[source],
        className,
      )}
    >
      {name}
    </span>
  );
}

/** The referring contact's name, read under the viewer's own access ("another contact" if they can't see it). */
function useContactName(id: string | undefined): string | null {
  const t = useTranslations("LeadSource");
  const [name, setName] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    void createDataClient()
      .from("contacts")
      .select("id, name, phone")
      .eq("id", id)
      .maybeSingle()
      .then(({ data }) => {
        if (!live) return;
        const row = data as { name?: string | null; phone?: string | null } | null;
        setName({ id, name: row ? row.name?.trim() || row.phone || t("anotherContact") : t("anotherContact") });
      });
    return () => {
      live = false;
    };
  }, [id, t]);
  return id && name?.id === id ? name.name : null;
}

/** The line under the chip: ad, form, page or campaign; who referred them; a note; or that it was worked out later. */
export function LeadSourceSummary({ source, detail }: { source: string | null | undefined; detail?: LeadSourceDetail | null }) {
  const t = useTranslations("LeadSource");
  const referrer = useContactName(source === "referral" ? detail?.referred_by_contact_id : undefined);
  if (!isLeadSource(source)) return null;
  const parts: string[] = [];
  const summary = detailSummary(source, detail);
  if (source === "meta_ad" && summary) parts.push(t("detail.ad", { name: summary }));
  else if (source === "meta_lead_form" && summary) parts.push(t("detail.form", { name: summary }));
  else if (source === "website" && summary) parts.push(summary);
  if (referrer) parts.push(t("detail.referredBy", { name: referrer }));
  if (source !== "meta_ad" && source !== "meta_lead_form" && source !== "website" && detail?.note) parts.push(detail.note);
  if (detail?.backfill && source === "other") parts.push(t("detail.backfilled"));
  if (!parts.length) return null;
  return <p className="mt-1 break-words text-xs text-muted-foreground">{parts.join(" · ")}</p>;
}

type Saved = { lead_source: LeadSource; lead_source_detail: LeadSourceDetail };

/**
 * Lead source with its detail and, for people who can edit (agent and
 * up), a Change button. Viewers see the chip and nothing to press.
 * `save` writes the row; RLS decides who may (contacts_update,
 * deals_update), and the database logs the change in the activity.
 */
export function LeadSourceField({
  source,
  detail,
  canEdit,
  save,
  excludeContactId,
  className,
  quiet,
}: {
  source: string | null | undefined;
  detail?: LeadSourceDetail | null;
  canEdit: boolean;
  save: (next: Saved) => Promise<boolean>;
  /** Kept in a form until its own Save: no "saved" toast here. */
  quiet?: boolean;
  /** The contact itself, kept out of "Referred by". */
  excludeContactId?: string | null;
  className?: string;
}) {
  const t = useTranslations("LeadSource");
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("min-w-0", className)} data-testid="lead-source-field">
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">{t("label")}</span>
        <LeadSourceChip source={source} detail={detail} />
        {canEdit && (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
              aria-label={t("editor.change")}
              className="inline-flex size-7 max-md:size-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Pencil className="size-3.5" />
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80">
              {open && (
                <LeadSourceEditor
                  source={isLeadSource(source) ? source : "other"}
                  detail={detail ?? {}}
                  excludeContactId={excludeContactId ?? null}
                  onCancel={() => setOpen(false)}
                  onSave={async (next) => {
                    const ok = await save(next);
                    if (ok) {
                      if (!quiet) toast.success(t("editor.saved"));
                      setOpen(false);
                    } else {
                      toast.error(t("editor.saveFailed"));
                    }
                  }}
                />
              )}
            </PopoverContent>
          </Popover>
        )}
      </div>
      <LeadSourceSummary source={source} detail={detail} />
    </div>
  );
}

interface ContactHit {
  id: string;
  name: string | null;
  phone: string | null;
}

function likeTerm(term: string) {
  return term.replace(/[%_,()*\\.:]/g, " ").trim();
}

function LeadSourceEditor({
  source: initialSource,
  detail,
  excludeContactId,
  onSave,
  onCancel,
}: {
  source: LeadSource;
  detail: LeadSourceDetail;
  excludeContactId: string | null;
  onSave: (next: Saved) => Promise<void>;
  onCancel: () => void;
}) {
  const t = useTranslations("LeadSource");
  const id = useId();
  const [source, setSource] = useState<LeadSource>(initialSource);
  const [note, setNote] = useState(detail.note ?? "");
  const [referredBy, setReferredBy] = useState<string | null>(detail.referred_by_contact_id ?? null);
  const referrerName = useContactName(referredBy ?? undefined);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (source !== "referral" || referredBy) return;
    const term = likeTerm(query);
    if (!term) return;
    const handle = setTimeout(async () => {
      const { data } = await createDataClient()
        .from("contacts")
        .select("id, name, phone")
        .or(`name.ilike.*${term}*,phone.ilike.*${term}*`)
        .order("updated_at", { ascending: false })
        .limit(6);
      setHits(((data as ContactHit[] | null) ?? []).filter((c) => c.id !== excludeContactId));
    }, 200);
    return () => clearTimeout(handle);
  }, [query, source, referredBy, excludeContactId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave(handEdit(detail, { source, note, referredBy }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3" data-testid="lead-source-editor">
      <p className="text-sm font-medium text-popover-foreground">{t("label")}</p>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-source`} className="text-xs">
          {t("editor.source")}
        </Label>
        <Select value={source} onValueChange={(v) => isLeadSource(v) && setSource(v)}>
          <SelectTrigger id={`${id}-source`} className="w-full" aria-label={t("editor.source")}>
            <SelectValue>{t(`sources.${source}`)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PICKABLE_LEAD_SOURCES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`sources.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {source === "referral" && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-ref`} className="text-xs">
            {t("editor.referredBy")}
          </Label>
          {referredBy ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-border px-2.5 py-1.5 text-sm">
              {referrerName ? (
                <span className="truncate" data-testid="lead-source-referrer-name">{referrerName}</span>
              ) : (
                // Shimmer while the name loads, never loading text.
                <Skeleton className="h-4 w-28" data-testid="lead-source-referrer-loading" />
              )}
              <button
                type="button"
                onClick={() => {
                  setReferredBy(null);
                  setQuery("");
                }}
                aria-label={t("editor.clearReferrer")}
                className="inline-flex size-6 max-md:size-11 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id={`${id}-ref`}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("editor.referredByPlaceholder")}
                  className="pl-8"
                  autoComplete="off"
                />
              </div>
              {likeTerm(query) !== "" && hits.length > 0 && (
                <ul className="max-h-40 overflow-y-auto rounded-md border border-border py-1" role="listbox">
                  {hits.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => setReferredBy(c.id)}
                        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-sm hover:bg-muted max-md:min-h-11"
                      >
                        <span className="truncate">{c.name?.trim() || c.phone}</span>
                        {c.name && c.phone && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{c.phone}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-note`} className="text-xs">
          {t("editor.note")}
        </Label>
        <Input
          id={`${id}-note`}
          value={note}
          maxLength={NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("editor.notePlaceholder")}
        />
      </div>

      <p className="text-xs text-muted-foreground">{t("editor.help")}</p>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} className="max-md:h-11">
          {t("editor.cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={busy} className="max-md:h-11">
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          {t("editor.save")}
        </Button>
      </div>
    </form>
  );
}

/** "Lead source: All" dropdown for Boards and Contacts. */
export function LeadSourceFilterSelect({
  value,
  onChange,
  className,
}: {
  value: LeadSourceFilter;
  onChange: (next: LeadSourceFilter) => void;
  className?: string;
}) {
  const t = useTranslations("LeadSource");
  const current = value === "all" ? t("filter.all") : t(`sources.${value}`);
  return (
    <Select value={value} onValueChange={(v) => onChange(v === "all" || isLeadSource(v) ? (v as LeadSourceFilter) : "all")}>
      <SelectTrigger
        aria-label={t("filter.label")}
        data-testid="lead-source-filter"
        className={cn(
          "shrink-0 bg-card",
          value !== "all" && "border-primary/50 bg-primary/10 text-foreground",
          className,
        )}
      >
        <SelectValue>{t("filter.button", { source: current })}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{t("filter.all")}</SelectItem>
        {LEAD_SOURCES.map((s) => (
          <SelectItem key={s} value={s}>
            {t(`sources.${s}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Shown when the lead source filter hides every card or contact. */
export function SourceFilterEmpty({ source, onClear }: { source: LeadSource; onClear: () => void }) {
  const t = useTranslations("LeadSource");
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border bg-card/50 p-4" data-testid="lead-source-filter-empty">
      <p className="text-sm text-muted-foreground">{t("filter.none", { source: t(`sources.${source}`) })}</p>
      <Button variant="outline" size="sm" onClick={onClear} className="max-md:h-11">
        {t("filter.clear")}
      </Button>
    </div>
  );
}
