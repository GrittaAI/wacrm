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
import { Button } from "@/components/ui/button";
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
        <ul className="max-h-72 space-y-1 overflow-y-auto" aria-busy={hits === null}>
          {hits !== null && hits.length === 0 && (
            <li className="py-6 text-center text-sm text-muted-foreground">{t("noResults")}</li>
          )}
          {(hits ?? []).map((c) => {
            const disabled = disabledIds.has(c.id);
            return (
              <li key={c.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/60">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{c.name || c.phone}</p>
                  {c.name && c.phone && <p className="truncate text-xs text-muted-foreground">{c.phone}</p>}
                </div>
                {disabled ? (
                  <span className="text-xs text-muted-foreground">{disabledLabel}</span>
                ) : (
                  <Button size="sm" variant="outline" disabled={busyId !== null} onClick={() => pick(c)}>
                    {actionLabel}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
