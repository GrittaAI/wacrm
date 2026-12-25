"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { RefreshCw } from "lucide-react";
import { createDataClient } from "@/lib/data/client";
import type { Pipeline } from "@/types";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useIdleRefresh } from "@/hooks/use-idle-refresh";
import { Button } from "@/components/ui/button";
import { BoardsHeader, BoardTabs, type BoardTab } from "@/components/boards/board-tabs";
import { BoardSkeleton, BoardTabsSkeleton } from "@/components/boards/board-skeleton";
import { OpportunityBoardView } from "@/components/boards/opportunity-board-view";
import { PipelineBoardView } from "@/components/boards/pipeline-board-view";
import { AddBoardDialog } from "@/components/boards/add-board-dialog";
import {
  boardHref,
  openCountsByBoard,
  opportunityBoardName,
  orderBoards,
  selectBoard,
  BOARDS_PATH,
} from "@/lib/pipelines/boards";
import { parseSourceFilter, type LeadSourceFilter } from "@/lib/lead-source/sources";

/** A board link that keeps the lead source filter (?source=). */
function withSource(href: string, source: LeadSourceFilter): string {
  if (source === "all") return href;
  return `${href}${href.includes("?") ? "&" : "?"}source=${source}`;
}

// `useSearchParams` needs a Suspense boundary (see settings/page.tsx):
// a thin wrapper supplies it; the inner component reads `?board=`.
export default function BoardsPage() {
  return (
    <Suspense fallback={<BoardsSkeleton />}>
      <BoardsScreen />
    </Suspense>
  );
}

/** Shapes only, while the screen's code and URL are read. */
function BoardsSkeleton() {
  return (
    <div className="space-y-5" aria-hidden>
      <div className="space-y-2">
        <div className="h-8 w-40 rounded skeleton-shimmer" />
        <div className="h-4 w-72 max-w-full rounded skeleton-shimmer" />
      </div>
      <BoardTabsSkeleton />
      <BoardSkeleton />
    </div>
  );
}

/**
 * One screen for every board. Tabs: the Opportunity board (the account's
 * enquiries pipeline) first, then each other board, then "Add board".
 * The open board is in the URL (?board=<id>; none = Opportunity).
 */
function BoardsScreen() {
  const t = useTranslations("Boards");
  const tc = useTranslations("Coaching.common");
  const tEnq = useTranslations("Coaching.enquiries");
  const router = useRouter();
  const searchParams = useSearchParams();
  const boardParam = searchParams.get("board");
  const { accountId } = useAuth();
  const canAddBoard = useCan("edit-settings");
  // The lead source filter (?source=), the same on every board; the
  // Dashboard's "Leads by source" tile links here with it.
  const sourceFilter = parseSourceFilter(searchParams.get("source"));
  const setSourceFilter = useCallback(
    (next: LeadSourceFilter) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next === "all") params.delete("source");
      else params.set("source", next);
      const query = params.toString();
      router.replace(query ? `${BOARDS_PATH}?${query}` : BOARDS_PATH, { scroll: false });
    },
    [router, searchParams],
  );

  const [boards, setBoards] = useState<Pipeline[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [counts, setCounts] = useState<Map<string, number> | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const loadCounts = useCallback(
    async (list: Pipeline[]) => {
      if (!accountId) return;
      // One call for every tab: open cards per board, counted under the
      // same row-level security as the boards (an agent counts only the
      // cards they can open). A board with no open cards has no row.
      const { data, error } = await createDataClient().rpc("board_open_counts", { p_account_id: accountId });
      if (error || !Array.isArray(data)) return;
      setCounts(openCountsByBoard(list, data as { pipeline_id: string; open_count: number | string }[]));
    },
    [accountId],
  );

  const loadBoards = useCallback(async () => {
    if (!accountId) return;
    try {
      const { data, error } = await createDataClient()
        .from("pipelines")
        .select("*")
        .eq("account_id", accountId)
        .order("created_at");
      if (error) throw error;
      const list = (data ?? []) as Pipeline[];
      setBoards(list);
      setFailed(false);
      await loadCounts(list);
    } catch {
      setFailed(true);
    }
  }, [accountId, loadCounts]);

  useEffect(() => {
    void loadBoards();
  }, [loadBoards]);
  // Tab names and counts pick up teammates' changes every minute while
  // the page is in use, and stop when nobody is (owner's rule: no
  // always-on database). See hooks/use-idle-refresh.ts.
  useIdleRefresh(!!accountId, loadBoards);

  const refreshCounts = useCallback(() => {
    if (boards) void loadCounts(boards);
  }, [boards, loadCounts]);

  const { opportunity, others } = useMemo(() => orderBoards(boards ?? []), [boards]);
  const selection = useMemo(() => (boards ? selectBoard(boardParam, boards) : null), [boards, boardParam]);

  // A link to a board that's gone (deleted, or another account's) opens Opportunity.
  useEffect(() => {
    if (selection?.kind === "missing") router.replace(BOARDS_PATH, { scroll: false });
  }, [selection, router]);

  // A brand-new account's Opportunity board is made by its first load;
  // pick up its name for the tab once it exists.
  const onOpportunityId = useCallback(
    (id: string) => {
      if (boards && !boards.some((b) => b.id === id)) void loadBoards();
    },
    [boards, loadBoards],
  );

  const opportunityId = opportunity?.id ?? null;
  const tabs: BoardTab[] = [
    {
      id: opportunityId,
      href: withSource(BOARDS_PATH, sourceFilter),
      name: opportunityBoardName(opportunity?.name, tEnq("title")),
      count: opportunityId ? counts?.get(opportunityId) : counts ? 0 : undefined,
      testId: "board-tab-opportunity",
    },
    ...others.map((b) => ({
      id: b.id,
      href: withSource(boardHref(b.id), sourceFilter),
      name: b.name,
      count: counts?.get(b.id),
      testId: `board-tab-${b.id}`,
    })),
  ];
  const activeHref = withSource(selection?.kind === "board" ? boardHref(selection.board.id) : BOARDS_PATH, sourceFilter);

  const tabsNode = (
    <BoardTabs
      tabs={tabs}
      activeHref={activeHref}
      loading={!boards}
      canAddBoard={canAddBoard}
      onAddBoard={() => setAddOpen(true)}
    />
  );

  let body: React.ReactNode;
  if (failed && !boards) {
    body = (
      <div className="space-y-5">
        <BoardsHeader />
        <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-10 text-center">
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
          <Button variant="outline" onClick={() => void loadBoards()}>
            <RefreshCw className="size-4" />
            {tc("tryAgain")}
          </Button>
        </div>
      </div>
    );
  } else if (boardParam && selection?.kind !== "opportunity" && selection?.kind !== "board") {
    // A specific board was asked for: wait for the list before showing it.
    body = (
      <div className="space-y-5">
        <BoardsHeader />
        {tabsNode}
        <BoardSkeleton />
      </div>
    );
  } else if (selection?.kind === "board") {
    body = (
      <PipelineBoardView
        key={selection.board.id}
        pipeline={selection.board}
        tabs={tabsNode}
        onBoardsChanged={() => void loadBoards()}
        onBoardDeleted={(id) => {
          // Off the deleted board straight away, to Opportunity, rather
          // than waiting for the reload to notice it's gone.
          setBoards((current) => (current ? current.filter((b) => b.id !== id) : current));
          router.replace(BOARDS_PATH, { scroll: false });
        }}
        onCardsChanged={refreshCounts}
        sourceFilter={sourceFilter}
        onSourceFilter={setSourceFilter}
      />
    );
  } else {
    body = (
      <OpportunityBoardView
        tabs={tabsNode}
        onBoardId={onOpportunityId}
        onCardsChanged={refreshCounts}
        sourceFilter={sourceFilter}
        onSourceFilter={setSourceFilter}
      />
    );
  }

  return (
    <>
      {body}
      {canAddBoard && (
        <AddBoardDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          onCreated={(board) => {
            // Add the new board to the tabs before opening it, so the URL
            // never points at a board the list doesn't have yet.
            setBoards((current) => (current && !current.some((b) => b.id === board.id) ? [...current, board] : current));
            router.push(boardHref(board.id), { scroll: false });
            void loadBoards();
          }}
        />
      )}
    </>
  );
}
