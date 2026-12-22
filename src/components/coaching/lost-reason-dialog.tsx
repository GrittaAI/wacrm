"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { LOST_REASONS, type LostReason } from "@/lib/coaching/enquiries";
import { cn } from "@/lib/utils";

interface LostReasonDialogProps {
  name: string | null;
  onCancel: () => void;
  onConfirm: (reason: LostReason) => Promise<void> | void;
}

/** Asks why an enquiry was lost before it moves to Lost. */
export function LostReasonDialog({ name, onCancel, onConfirm }: LostReasonDialogProps) {
  const t = useTranslations("Coaching.enquiries.lost");
  const tc = useTranslations("Coaching.common");
  const [reason, setReason] = useState<LostReason | null>(null);
  const [saving, setSaving] = useState(false);

  async function confirm() {
    if (!reason) return;
    setSaving(true);
    try {
      await onConfirm(reason);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={name !== null}
      onOpenChange={(open) => {
        if (!open && !saving) onCancel();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title", { name: name ?? "" })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label={t("title", { name: name ?? "" })} className="grid grid-cols-2 gap-2">
          {LOST_REASONS.map((r) => {
            const selected = reason === r;
            return (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setReason(r)}
                className={cn(
                  "flex min-h-11 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
                  selected
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {t(`reasons.${r}`)}
                {selected && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
              </button>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={saving}>
            {tc("cancel")}
          </Button>
          <Button onClick={confirm} disabled={!reason || saving}>
            {saving ? tc("saving") : t("confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
