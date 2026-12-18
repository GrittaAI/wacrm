"use client";

import { useRealtimeTopic } from "@/lib/realtime/use-realtime-topic";
import type { RowChange } from "@/lib/realtime/events";
import type { Message, Conversation } from "@/types";

interface UseRealtimeOptions {
  onMessageEvent?: (event: RowChange<Message>) => void;
  onConversationEvent?: (event: RowChange<Conversation>) => void;
  enabled?: boolean;
}

/**
 * Live message + conversation changes for the caller's account, from
 * the `messages` and `conversations` topics. `isConnected` is true only
 * while both are subscribed; its false → true transitions after the
 * first connect are the cue to refetch (events sent while disconnected
 * are not replayed).
 */
export function useRealtime({
  onMessageEvent,
  onConversationEvent,
  enabled = true,
}: UseRealtimeOptions) {
  const messages = useRealtimeTopic(
    "messages",
    (event) => onMessageEvent?.(event),
    { enabled },
  );
  const conversations = useRealtimeTopic(
    "conversations",
    (event) => onConversationEvent?.(event),
    { enabled },
  );
  return { isConnected: messages.isConnected && conversations.isConnected };
}
