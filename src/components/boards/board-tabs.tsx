"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { GatedButton } from "@/components/ui/gated-button";
import { useCan } from "@/hooks/use-can";
import { cn } from "@/lib/utils";

/**
 * The Boards screen's title row: "Boards", a line about boards, and the
 * open board's buttons. The line's "Drag a card…" half is only for people
 * who can move cards (the same right the card drag checks); a view-only
 * role gets the first half alone.
 */
export function BoardsHeader({ actions }: { actions?: ReactNode }) {
  const t = useTranslations("Boards");
  const canMoveCards = useCan("send-messages");
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-foreground">{t("title")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{canMoveCards ? t("subtitle") : t("subtitleViewOnly")}</p>
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export interface BoardTab {
  /** Pipeline id; null for the Opportunity tab before its board is known. */
  id: string | null;
  href: string;
  name: string;
  /** Open cards on the board; undefined while counting. */
  count?: number;
  testId: string;
}

interface BoardTabsProps {
  tabs: BoardTab[];
  /** href of the open tab. */
  activeHref: string;
  /** Boards not loaded yet: show tab-shaped placeholders. */
  loading?: boolean;
  canAddBoard: boolean;
  onAddBoard: () => void;
}

/**
 * One tab per board (Opportunity first) and "Add board". Tabs are links,
 * so the open board lives in the URL and survives a refresh. On phones
 * they scroll sideways with no scroll bar.
 */
export function BoardTabs({ tabs, activeHref, loading, canAddBoard, onAddBoard }: BoardTabsProps) {
  const t = useTranslations("Boards");
  const tGate = useTranslations("GatedButton");

  return (
    <div className="-mx-1 flex items-center gap-1 overflow-x-auto border-b border-border px-1 max-md:scrollbar-none max-sm:-mx-4 max-sm:px-4">
      <div role="tablist" aria-label={t("title")} className="flex items-center gap-1" data-testid="board-tabs">
        {loading
          ? [0, 1, 2].map((i) => (
              <span key={i} className="flex h-10 shrink-0 items-center px-3 max-md:h-11" aria-hidden>
                <span className="h-4 w-24 rounded skeleton-shimmer" />
              </span>
            ))
          : tabs.map((tab) => {
              const active = tab.href === activeHref;
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  scroll={false}
                  role="tab"
                  aria-selected={active}
                  data-testid={tab.testId}
                  data-board-id={tab.id ?? undefined}
                  className={cn(
                    "-mb-px inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm transition-colors max-md:h-11 max-md:px-4 max-md:text-[15px]",
                    active
                      ? "border-primary font-semibold text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.name}
                  {tab.count === undefined ? (
                    <span className="inline-block h-3 w-4 rounded skeleton-shimmer" aria-hidden />
                  ) : (
                    <span
                      className="text-xs font-medium text-muted-foreground tabular-nums"
                      aria-label={t("openCount", { count: tab.count })}
                      title={t("openCount", { count: tab.count })}
                      data-testid={`${tab.testId}-count`}
                    >
                      {tab.count}
                    </span>
                  )}
                </Link>
              );
            })}
      </div>
      {!loading && (
        <GatedButton
          variant="ghost"
          canAct={canAddBoard}
          gateReason={tGate("reasons.createPipelines")}
          onClick={onAddBoard}
          data-testid="boards-add-board"
          wrapperClassName="shrink-0"
          className="h-10 cursor-pointer gap-1.5 px-3 font-semibold text-primary hover:bg-transparent hover:text-primary/80 max-md:h-11"
        >
          <Plus className="size-4" aria-hidden />
          {t("addBoard")}
        </GatedButton>
      )}
    </div>
  );
}
