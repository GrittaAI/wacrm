/**
 * The Enquiries board's columns and summary, worked out from what the
 * page loads. Pure, so the ordering and counts are tested on their own.
 */
import { isLeadSource, type LeadSource, type LeadSourceDetail } from '@/lib/lead-source/sources';
import { compareCards } from '@/lib/pipelines/card-order';
import { orderStages } from './enquiry-stages';
import {
  isEnquiryStageKey,
  waitLevel,
  type EnquiryStageKey,
  type LostReason,
  type WaitLevel,
} from './enquiries';

export interface BoardStage {
  id: string;
  name: string;
  color: string;
  position: number;
  stage_key: string | null;
}

export interface BoardDeal {
  id: string;
  stage_id: string;
  contact_id: string | null;
  title: string;
  /** Place in its stage (076); smallest at the top. */
  position?: number | null;
  status?: string | null;
  lost_reason?: string | null;
  created_at: string;
  updated_at?: string | null;
  closed_at?: string | null;
  /** Where the card came from (migration 080). */
  lead_source?: string | null;
  lead_source_detail?: LeadSourceDetail | null;
  contact?: { id: string; name: string | null; phone: string | null } | null;
}

export interface BoardConversation {
  id: string;
  contact_id: string;
  last_message_text?: string | null;
  last_message_at?: string | null;
  last_inbound_at?: string | null;
  last_reply_at?: string | null;
}

export interface EnquiryCardData {
  dealId: string;
  contactId: string | null;
  name: string;
  phone: string | null;
  stageId: string;
  stageKey: EnquiryStageKey | null;
  lostReason: LostReason | null;
  conversationId: string | null;
  lastMessageText: string | null;
  lastActivityAt: string;
  wait: { level: WaitLevel; minutes: number };
  clientId: string | null;
  /** Place in its stage (deals.position); the board shows cards in this order. */
  position: number | null;
  createdAt: string;
  leadSource: LeadSource | null;
  leadSourceDetail: LeadSourceDetail;
}

export interface EnquiryColumn {
  stage: BoardStage;
  key: EnquiryStageKey | null;
  cards: EnquiryCardData[];
}

/** Won and Lost only show what closed recently. */
export const CLOSED_SHOWN_DAYS = 30;

export function buildEnquiryBoard(
  input: {
    stages: readonly BoardStage[];
    deals: readonly BoardDeal[];
    conversations: readonly BoardConversation[];
    /** contact_id → coaching client id */
    clients: ReadonlyMap<string, string>;
  },
  now: Date,
  monthStart: Date
): {
  columns: EnquiryColumn[];
  summary: { waiting: number; wonThisMonth: number; lostThisMonth: number };
} {
  const stages = orderStages(input.stages);
  const keyById = new Map(
    stages.map((s) => [s.id, isEnquiryStageKey(s.stage_key) ? s.stage_key : null])
  );
  const convByContact = new Map<string, BoardConversation>();
  for (const c of input.conversations) {
    const prev = convByContact.get(c.contact_id);
    if (!prev || (c.last_message_at ?? '') > (prev.last_message_at ?? '')) {
      convByContact.set(c.contact_id, c);
    }
  }
  const closedCutoff = now.getTime() - CLOSED_SHOWN_DAYS * 86_400_000;
  const summary = { waiting: 0, wonThisMonth: 0, lostThisMonth: 0 };
  const byStage = new Map<string, EnquiryCardData[]>(stages.map((s) => [s.id, []]));

  for (const deal of input.deals) {
    const list = byStage.get(deal.stage_id);
    if (!list) continue;
    const key = keyById.get(deal.stage_id) ?? null;
    const closed = key === 'won' || key === 'lost';
    const closedAt = new Date(deal.closed_at ?? deal.updated_at ?? deal.created_at).getTime();
    if (closed) {
      if (closedAt >= monthStart.getTime()) {
        if (key === 'won') summary.wonThisMonth++;
        else summary.lostThisMonth++;
      }
      if (closedAt < closedCutoff) continue;
    }
    const conv = deal.contact_id ? convByContact.get(deal.contact_id) : undefined;
    const wait = closed
      ? { level: 'none' as const, minutes: 0 }
      : waitLevel(conv?.last_inbound_at ?? null, conv?.last_reply_at ?? null, now);
    if (wait.level !== 'none') summary.waiting++;
    list.push({
      dealId: deal.id,
      contactId: deal.contact_id,
      name: deal.contact?.name?.trim() || deal.contact?.phone || deal.title,
      phone: deal.contact?.phone ?? null,
      stageId: deal.stage_id,
      stageKey: key,
      lostReason:
        deal.lost_reason === 'price' ||
        deal.lost_reason === 'timing' ||
        deal.lost_reason === 'no_reply' ||
        deal.lost_reason === 'other'
          ? deal.lost_reason
          : null,
      conversationId: conv?.id ?? null,
      lastMessageText: conv?.last_message_text ?? null,
      lastActivityAt: conv?.last_message_at ?? deal.updated_at ?? deal.created_at,
      wait,
      clientId: deal.contact_id ? (input.clients.get(deal.contact_id) ?? null) : null,
      position: deal.position ?? null,
      createdAt: deal.created_at,
      leadSource: isLeadSource(deal.lead_source) ? deal.lead_source : null,
      leadSourceDetail: deal.lead_source_detail ?? {},
    });
  }

  const columns = stages.map((stage) => {
    const cards = byStage.get(stage.id) ?? [];
    // The team's own order (dragged cards stay put). Migration 076 seeded
    // it from the old "longest waiting first" sort; see docs/DECISIONS.md.
    cards.sort((a, b) =>
      compareCards(
        { id: a.dealId, stage_id: a.stageId, position: a.position, created_at: a.createdAt },
        { id: b.dealId, stage_id: b.stageId, position: b.position, created_at: b.createdAt }
      )
    );
    return { stage, key: keyById.get(stage.id) ?? null, cards };
  });
  return { columns, summary };
}
