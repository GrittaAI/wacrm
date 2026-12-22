/**
 * The short chat history shown when a coach opens an enquiry card:
 * which of the lead's messages already got an answer and which are
 * still waiting for one.
 */
export interface ChatMessage {
  id: string;
  sender_type: 'customer' | 'agent' | 'bot';
  content_type: string;
  content_text: string | null;
  status: string;
  created_at: string;
}

export interface ChatLine extends ChatMessage {
  /** From the lead (left) or from the coach's side (right). */
  side: 'them' | 'you';
  /** A lead's message nobody has answered yet. */
  unanswered: boolean;
}

/** Oldest first; a lead's message counts as answered once anything is sent after it. */
export function chatLines(messages: readonly ChatMessage[]): ChatLine[] {
  const ordered = [...messages].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id.localeCompare(b.id),
  );
  let lastSentAt = -1;
  ordered.forEach((m, i) => {
    if (m.sender_type !== 'customer' && m.status !== 'failed') lastSentAt = i;
  });
  return ordered.map((m, i) => {
    const side = m.sender_type === 'customer' ? 'them' : 'you';
    return { ...m, side, unanswered: side === 'them' && i > lastSentAt };
  });
}

export function unansweredCount(lines: readonly ChatLine[]): number {
  return lines.filter((l) => l.unanswered).length;
}
