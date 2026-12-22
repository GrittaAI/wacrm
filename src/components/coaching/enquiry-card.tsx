"use client";

import Link from "next/link";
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
import { cn } from "@/lib/utils";
import { WaitBadge, useDuration } from "./wait-badge";

export interface EnquiryCardActions {
  canAct: boolean;
  /** The board's clock, so ages tick together. */
  now: Date;
  columns: EnquiryColumn[];
  onMove: (card: EnquiryCardData, stageId: string) => void;
  onMakeClient: (card: EnquiryCardData) => void;
  onMarkLost: (card: EnquiryCardData) => void;
}

function initial(name: string) {
  return (name.trim().charAt(0) || "?").toUpperCase();
}

export function EnquiryCard({
  card,
  actions,
  isOverlay,
}: {
  card: EnquiryCardData;
  actions: EnquiryCardActions;
  isOverlay?: boolean;
}) {
  const t = useTranslations("Coaching.enquiries");
  const duration = useDuration();
  const minutesAgo = Math.max(0, Math.floor((actions.now.getTime() - new Date(card.lastActivityAt).getTime()) / 60_000));
  const closed = card.stageKey === "won" || card.stageKey === "lost";

  return (
    <div
      className={cn(
        "group relative rounded-xl border bg-card px-3 py-2.5 text-left shadow-sm transition-shadow",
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
            {card.conversationId && !isOverlay ? (
              <Link
                href={`/inbox?c=${card.conversationId}`}
                className="truncate text-sm font-semibold text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
              >
                {card.name}
              </Link>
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
  const tStages = useTranslations("Coaching.enquiries.stages");
  const router = useRouter();
  const others = actions.columns.filter((c) => c.stage.id !== card.stageId);
  return (
    // Keeps the board's drag sensors from treating menu use as a drag.
    <span
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("card.actions", { name: card.name })}
          className="-mr-1 -mt-0.5 inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary data-[popup-open]:bg-muted"
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {card.conversationId && (
            <DropdownMenuItem onClick={() => router.push(`/inbox?c=${card.conversationId}`)}>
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
                  {c.key ? tStages(c.key) : c.stage.name}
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
