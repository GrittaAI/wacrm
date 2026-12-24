"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { ContactPickerDialog } from "./contact-picker-dialog";

interface AddEnquiryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pipelineId: string;
  newStageId: string;
  /** Contacts already on the board with an open enquiry. */
  openContactIds: ReadonlySet<string>;
  onAdded: () => void;
}

/** Puts an existing contact in the board's New column. */
export function AddEnquiryDialog({
  open,
  onOpenChange,
  pipelineId,
  newStageId,
  openContactIds,
  onAdded,
}: AddEnquiryDialogProps) {
  const t = useTranslations("Coaching.enquiries.addDialog");
  const { user, accountId, defaultCurrency } = useAuth();

  return (
    <ContactPickerDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description")}
      actionLabel={t("add")}
      disabledIds={openContactIds}
      disabledLabel={t("alreadyOpen")}
      onPick={async (contact) => {
        if (!user || !accountId) return;
        const name = contact.name?.trim() || contact.phone || "";
        const { error } = await createDataClient().from("deals").insert({
          user_id: user.id,
          account_id: accountId,
          pipeline_id: pipelineId,
          stage_id: newStageId,
          contact_id: contact.id,
          title: name,
          value: 0,
          currency: defaultCurrency,
          status: "open",
        });
        if (error) {
          toast.error(t("failed"));
          return;
        }
        toast.success(t("added", { name }));
        onAdded();
        onOpenChange(false);
      }}
    />
  );
}
