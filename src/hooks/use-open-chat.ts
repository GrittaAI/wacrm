"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

/** Opens the chat with a card's person, starting an empty one when they never wrote. */
export function useOpenChat() {
  const router = useRouter();
  const t = useTranslations("LeadSheets.openChat");
  const [opening, setOpening] = useState(false);

  const openChat = useCallback(
    async (dealId: string) => {
      setOpening(true);
      try {
        const res = await fetch("/api/chats/open", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ dealId }),
        });
        const body = (await res.json().catch(() => null)) as { conversationId?: string; error?: string } | null;
        if (!res.ok || !body?.conversationId) {
          toast.error(body?.error ?? t("failed"));
          return;
        }
        router.push(`/inbox?c=${body.conversationId}`);
      } catch {
        toast.error(t("failed"));
      } finally {
        setOpening(false);
      }
    },
    [router, t],
  );

  return { openChat, opening };
}
