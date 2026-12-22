"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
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
import { useAuth } from "@/hooks/use-auth";

interface ContactHit {
  id: string;
  name: string | null;
  phone: string | null;
}

interface AddEnquiryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipelineId: string;
  newStageId: string;
  /** Contacts already on the board with an open enquiry. */
  openContactIds: ReadonlySet<string>;
  onAdded: () => void;
}

/** Escapes a term for a PostgREST ilike filter inside or(). */
function likeTerm(term: string) {
  return term.replace(/[%_,()*\\]/g, " ").trim();
}

export function AddEnquiryDialog({
  open,
  onOpenChange,
  pipelineId,
  newStageId,
  openContactIds,
  onAdded,
}: AddEnquiryDialogProps) {
  const t = useTranslations("Coaching.enquiries.addDialog");
  const { user, accountId } = useAuth();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      // Clear the search for the next time it opens.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQuery("");
      setHits([]);
      return;
    }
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

  async function add(contact: ContactHit) {
    if (!user || !accountId) return;
    setBusyId(contact.id);
    const name = contact.name?.trim() || contact.phone || "";
    const { error } = await createDataClient().from("deals").insert({
      user_id: user.id,
      account_id: accountId,
      pipeline_id: pipelineId,
      stage_id: newStageId,
      contact_id: contact.id,
      title: name,
      value: 0,
      status: "open",
    });
    setBusyId(null);
    if (error) {
      toast.error(t("failed"));
      return;
    }
    toast.success(t("added", { name }));
    onAdded();
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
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
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {hits.length === 0 && (
            <li className="py-6 text-center text-sm text-muted-foreground">{t("noResults")}</li>
          )}
          {hits.map((c) => {
            const already = openContactIds.has(c.id);
            return (
              <li key={c.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/60">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{c.name || c.phone}</p>
                  {c.name && c.phone && <p className="truncate text-xs text-muted-foreground">{c.phone}</p>}
                </div>
                {already ? (
                  <span className="text-xs text-muted-foreground">{t("alreadyOpen")}</span>
                ) : (
                  <Button size="sm" variant="outline" disabled={busyId !== null} onClick={() => add(c)}>
                    <Plus className="size-3.5" />
                    {busyId === c.id ? "…" : t("add")}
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
