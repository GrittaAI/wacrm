"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { createDataClient } from "@/lib/data/client";

export interface ContactHit {
  id: string;
  name: string | null;
  phone: string | null;
}

interface ContactPickerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  actionLabel: string;
  /** Contacts that can't be picked, shown with `disabledLabel`. */
  disabledIds: ReadonlySet<string>;
  disabledLabel: string;
  onPick: (contact: ContactHit) => Promise<void> | void;
}

/** Strips characters that would break a PostgREST or() ilike filter. */
function likeTerm(term: string) {
  return term.replace(/[%_,()*\\.:]/g, " ").trim();
}

/** Search the account's contacts and pick one. */
export function ContactPickerDialog({
  open,
  onOpenChange,
  title,
  description,
  actionLabel,
  disabledIds,
  disabledLabel,
  onPick,
}: ContactPickerDialogProps) {
  const t = useTranslations("Coaching.enquiries.addDialog");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ContactHit[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const term = likeTerm(query);
    const handle = setTimeout(async () => {
      let q = createDataClient()
        .from("contacts")
        .select("id, name, phone")
        .order("updated_at", { ascending: false })
        .limit(8);
      if (term) q = q.or(`name.ilike.*${term}*,phone.ilike.*${term}*`);
      const { data } = await q;
      setHits((data as ContactHit[] | null) ?? []);
    }, 200);
    return () => clearTimeout(handle);
  }, [open, query]);

  async function pick(contact: ContactHit) {
    setBusyId(contact.id);
    try {
      await onPick(contact);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            autoFocus
            value={query}
            aria-label={t("search")}
            placeholder={t("search")}
            className="pl-8"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <ul className="max-h-72 space-y-1 overflow-y-auto max-md:max-h-[55vh]" aria-busy={hits === null}>
          {hits !== null && hits.length === 0 && (
            <li className="py-6 text-center text-sm text-muted-foreground">{t("noResults")}</li>
          )}
          {(hits ?? []).map((c) => {
            const disabled = disabledIds.has(c.id);
            const who = c.name || c.phone;
            return (
              <li key={c.id}>
                {/* The whole row is the button: tapping the name or the number
                    picks the person, not only the small button on the right. */}
                <button
                  type="button"
                  disabled={disabled || busyId !== null}
                  aria-label={disabled ? `${who}, ${disabledLabel}` : `${actionLabel} ${who}`}
                  onClick={() => pick(c)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none disabled:hover:bg-transparent max-md:min-h-14 max-md:px-3 max-md:py-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground max-md:text-[15px]">{who}</span>
                    {c.name && c.phone && <span className="block truncate text-xs text-muted-foreground max-md:text-sm">{c.phone}</span>}
                  </span>
                  {disabled ? (
                    <span className="text-xs text-muted-foreground">{disabledLabel}</span>
                  ) : (
                    <span aria-hidden className={cn(buttonVariants({ size: "sm", variant: "outline" }), "pointer-events-none")}>
                      {actionLabel}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
