"use client";

import { useEffect, useRef } from "react";

import { createDataClient } from "@/lib/data/client";
import { CONVERSATION_SELECT, normalizeConversations } from "@/lib/inbox/conversations";
import type { Conversation } from "@/types";

/**
 * Stands in for the conversation list in leads-only mode: loads the one
 * chat that was opened and hands it on the way the list does. Draws
 * nothing. The database decides whether this chat may be seen.
 */
export function SingleConversation({
  conversationId,
  resyncToken,
  onLoaded,
  onMissing,
}: {
  conversationId: string;
  resyncToken: number;
  onLoaded: (conversations: Conversation[]) => void;
  onMissing: () => void;
}) {
  // The latest callbacks, without fetching again when they change.
  const callbacks = useRef({ onLoaded, onMissing });
  useEffect(() => {
    callbacks.current = { onLoaded, onMissing };
  });

  useEffect(() => {
    let cancelled = false;
    void createDataClient()
      .from("conversations")
      .select(CONVERSATION_SELECT)
      .eq("id", conversationId)
      .limit(1)
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          console.error("Failed to fetch the conversation:", error.message);
          return;
        }
        if (!data?.length) callbacks.current.onMissing();
        else callbacks.current.onLoaded(normalizeConversations(data));
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, resyncToken]);

  return null;
}
