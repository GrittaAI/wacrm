import { describe, expect, it } from 'vitest';
import { chatLines, unansweredCount, type ChatMessage } from './enquiry-chat';

const msg = (id: string, sender: ChatMessage['sender_type'], minute: number, status = 'delivered'): ChatMessage => ({
  id,
  sender_type: sender,
  content_type: 'text',
  content_text: id,
  status,
  created_at: new Date(Date.UTC(2026, 11, 22, 10, minute)).toISOString(),
});

describe('chatLines', () => {
  it('puts messages oldest first and marks what the lead is still waiting on', () => {
    const lines = chatLines([msg('c', 'customer', 3), msg('a', 'customer', 1), msg('b', 'agent', 2)]);
    expect(lines.map((l) => l.id)).toEqual(['a', 'b', 'c']);
    expect(lines.map((l) => l.side)).toEqual(['them', 'you', 'them']);
    expect(lines.map((l) => l.unanswered)).toEqual([false, false, true]);
    expect(unansweredCount(lines)).toBe(1);
  });

  it('counts a bot reply as an answer but not a message that failed to send', () => {
    expect(unansweredCount(chatLines([msg('a', 'customer', 1), msg('b', 'bot', 2)]))).toBe(0);
    expect(unansweredCount(chatLines([msg('a', 'customer', 1), msg('b', 'agent', 2, 'failed')]))).toBe(1);
  });

  it('marks every message when nobody has answered yet', () => {
    expect(unansweredCount(chatLines([msg('a', 'customer', 1), msg('b', 'customer', 2)]))).toBe(2);
    expect(chatLines([])).toEqual([]);
  });
});
