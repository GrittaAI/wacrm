import { describe, expect, it } from 'vitest';
import type { MessageReaction } from '@/types';
import { applyReactionEvent } from './reaction-events';

const reaction = (
  id: string,
  over: Partial<MessageReaction> = {}
): MessageReaction => ({
  id,
  message_id: 'm1',
  conversation_id: 'c1',
  actor_type: 'customer',
  actor_id: 'contact-1',
  emoji: '👍',
  created_at: '2026-01-01T00:00:00Z',
  ...over,
});

describe('applyReactionEvent', () => {
  it('replaces one message’s reactions from a snapshot', () => {
    const prev = [
      reaction('r1'),
      reaction('temp-1', { actor_type: 'agent' }),
      reaction('r9', { message_id: 'm2' }),
    ];
    const next = applyReactionEvent(
      prev,
      {
        eventType: 'SNAPSHOT',
        message_id: 'm1',
        conversation_id: 'c1',
        reactions: [reaction('r2', { emoji: '❤️' })],
      },
      'c1'
    );
    expect(next.map((r) => r.id)).toEqual(['r9', 'r2']);
  });

  it('ignores other conversations', () => {
    const prev = [reaction('r1')];
    expect(
      applyReactionEvent(
        prev,
        { eventType: 'SNAPSHOT', message_id: 'm1', conversation_id: 'c2', reactions: [] },
        'c1'
      )
    ).toBe(prev);
    expect(
      applyReactionEvent(
        prev,
        { eventType: 'INSERT', new: reaction('r2', { conversation_id: 'c2' }), old: {} },
        'c1'
      )
    ).toBe(prev);
  });

  it('swaps an optimistic row on INSERT and dedupes', () => {
    const temp = reaction('temp-1', { actor_type: 'agent', actor_id: 'u1' });
    const real = reaction('r5', { actor_type: 'agent', actor_id: 'u1' });
    const next = applyReactionEvent(
      [temp],
      { eventType: 'INSERT', new: real, old: {} },
      'c1'
    );
    expect(next).toEqual([real]);
    expect(
      applyReactionEvent(next, { eventType: 'INSERT', new: real, old: {} }, 'c1')
    ).toBe(next);
  });

  it('applies UPDATE and DELETE by id', () => {
    const prev = [reaction('r1'), reaction('r2')];
    const updated = applyReactionEvent(
      prev,
      { eventType: 'UPDATE', new: reaction('r1', { emoji: '😂' }), old: { id: 'r1' } },
      'c1'
    );
    expect(updated[0].emoji).toBe('😂');
    const deleted = applyReactionEvent(
      updated,
      { eventType: 'DELETE', new: {} as MessageReaction, old: { id: 'r2' } },
      'c1'
    );
    expect(deleted.map((r) => r.id)).toEqual(['r1']);
  });
});
