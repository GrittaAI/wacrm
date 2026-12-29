"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRightLeft, BadgeCheck, MessageCircle, MoreHorizontal, UserCheck, UserPlus, XCircle } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { EnquiryCardData, EnquiryColumn } from "@/lib/coaching/enquiry-board";
import type { CardPlace } from "@/lib/pipelines/card-order";
import { useOpenChat } from "@/hooks/use-open-chat";
import { cn } from "@/lib/utils";
import { cardButtonKeys, useCardActivator } from "@/components/boards/card-drag";
import { WaitBadge, useDuration } from "./wait-badge";
import { LeadSourceChip } from "@/components/lead-source/lead-source";

export interface EnquiryCardActions {
  canAct: boolean;
  /** The board's clock, so ages tick together. */
  now: Date;
  columns: EnquiryColumn[];
  /**
   * Moves a card to a stage: dragged, with the cards it was dropped
   * between (`place`, as the screen showed them; it may be the same
   * stage); from the card's menu, without, so it goes to the top.
   */
  onMove: (card: EnquiryCardData, stageId: string, place?: CardPlace) => void;
  onMakeClient: (card: EnquiryCardData) => void;
  onMarkLost: (card: EnquiryCardData) => void;
  /** Opens the card's details: the latest chat and the way into the Inbox. */
  onOpen: (card: EnquiryCardData) => void;
  /** What a column is called on screen. */
  stageName: (stage: EnquiryColumn["stage"]) => string;
}

function initial(name: string) {
  return (name.trim().charAt(0) || "?").toUpperCase();
}

export function EnquiryCard({
  card,
  actions,
  isOverlay,
  cursorClass = "cursor-pointer",
}: {
  card: EnquiryCardData;
  actions: EnquiryCardActions;
  isOverlay?: boolean;
  /** The card's cursor class (card-drag.tsx cardCursor); the hand when not on a board. */
  cursorClass?: string;
}) {
  const t = useTranslations("Coaching.enquiries");
  const duration = useDuration();
  const minutesAgo = Math.max(0, Math.floor((actions.now.getTime() - new Date(card.lastActivityAt).getTime()) / 60_000));
  const closed = card.stageKey === "won" || card.stageKey === "lost";
  // On a board, for people who can drag: the name is the card's keyboard handle.
  const activator = useCardActivator();

  return (
    <div
      onClick={isOverlay ? undefined : () => actions.onOpen(card)}
      // The whole card opens the enquiry, so it is the tap target (see the phone test).
      data-tap-surface
      className={cn(
        "group relative rounded-xl border bg-card px-3 py-2.5 text-left shadow-sm transition-shadow",
        cursorClass,
        card.wait.level === "overdue" ? "border-red-500/40" : "border-border",
        isOverlay ? "shadow-xl" : "hover:shadow-md",
      )}
    >
      <div className="flex items-start gap-2.5 lg:gap-1.5 2xl:gap-2.5">
        <span
          aria-hidden
          className="mt-0.5 flex size-8 lg:hidden 2xl:flex shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary"
        >
          {initial(card.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {!isOverlay ? (
              <button
                type="button"
                ref={activator?.ref}
                {...activator?.props}
                aria-label={t("card.open", { name: card.name })}
                data-tap-cover
                className="truncate rounded-sm text-left text-sm font-semibold text-foreground hover:underline focus-visible:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.onOpen(card);
                }}
                // A press on the name opens the card; the rest of the card drags.
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                // The card's keyboard handle (Space picks it up, Enter opens it).
                {...cardButtonKeys(activator, { onKeyDown: (e) => e.stopPropagation() })}
              >
                {card.name}
              </button>
            ) : (
              <span className="truncate text-sm font-semibold text-foreground">{card.name}</span>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground">
            {card.lastMessageText || (card.phone ?? t("noMessage"))}
          </p>
        </div>
        {actions.canAct && !isOverlay && (
          <CardMenu card={card} actions={actions} />
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-[42px] lg:pl-0 2xl:pl-[42px]">
        <WaitBadge level={card.wait.level} minutes={card.wait.minutes} />
        <LeadSourceChip source={card.leadSource} detail={card.leadSourceDetail} />
        {card.clientId && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary">
            <BadgeCheck className="size-3" aria-hidden />
            {t("isClient")}
          </span>
        )}
        {card.stageKey === "lost" && card.lostReason && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            {t(`lost.reasons.${card.lostReason}`)}
          </span>
        )}
        {(card.wait.level === "none" || closed) && (
          <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">
            {t("since", { time: duration(minutesAgo) })}
          </span>
        )}
      </div>
    </div>
  );
}

function CardMenu({ card, actions }: { card: EnquiryCardData; actions: EnquiryCardActions }) {
  const t = useTranslations("Coaching.enquiries");
  const router = useRouter();
  const { openChat } = useOpenChat();
  const others = actions.columns.filter((c) => c.stage.id !== card.stageId);
  return (
    // Keeps the board's drag sensors from treating menu use as a drag,
    // and menu clicks (which bubble out of the portal) from opening the card.
    <span
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("card.actions", { name: card.name })}
          className="-mr-1 -mt-0.5 inline-flex size-8 max-md:-mr-2 max-md:-mt-1.5 max-md:size-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary data-[popup-open]:bg-muted"
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {(card.conversationId || card.contactId) && (
            <DropdownMenuItem
              onClick={() =>
                card.conversationId ? router.push(`/inbox?c=${card.conversationId}`) : void openChat(card.dealId)
              }
            >
              <MessageCircle />
              {t("card.openChat")}
            </DropdownMenuItem>
          )}
          {card.clientId ? (
            <DropdownMenuItem onClick={() => router.push(`/clients/${card.clientId}`)}>
              <UserCheck />
              {t("card.viewClient")}
            </DropdownMenuItem>
          ) : (
            card.contactId && (
              <DropdownMenuItem onClick={() => actions.onMakeClient(card)}>
                <UserPlus />
                {t("card.makeClient")}
              </DropdownMenuItem>
            )
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ArrowRightLeft />
              {t("card.moveTo")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {others.map((c) => (
                <DropdownMenuItem key={c.stage.id} onClick={() => actions.onMove(card, c.stage.id)}>
                  <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: c.stage.color }} />
                  {actions.stageName(c.stage)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {card.stageKey !== "lost" && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => actions.onMarkLost(card)}>
                <XCircle />
                {t("card.markLost")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
