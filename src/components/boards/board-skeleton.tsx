import { BOARD_COLUMN_WIDTH } from "./board-layout";
import { cn } from "@/lib/utils";

/**
 * Column-shaped shimmer shown while a board's cards load: six columns as
 * wide as the real ones (so nothing is cut off at 1440px), each with a
 * header line and a couple of card shapes. Shapes only, no text.
 */
export function BoardSkeleton({ columns = 6 }: { columns?: number }) {
  return (
    <div className="flex gap-3 overflow-hidden pb-4" aria-hidden data-testid="board-skeleton">
      {Array.from({ length: columns }, (_, i) => (
        <div
          key={i}
          className={cn(BOARD_COLUMN_WIDTH, "flex h-72 flex-col gap-3 rounded-xl border border-border bg-muted/30 p-3 lg:p-2.5")}
        >
          <div className="h-4 w-2/3 rounded skeleton-shimmer" />
          <div className="h-20 rounded-lg skeleton-shimmer" />
          {i % 2 === 0 && <div className="h-20 rounded-lg skeleton-shimmer" />}
        </div>
      ))}
    </div>
  );
}

/** Tab-shaped shimmer for the board tab row, the same height as the real tabs. */
export function BoardTabsSkeleton() {
  return (
    <div className="-mx-1 flex items-center gap-1 overflow-hidden border-b border-border px-1 max-sm:-mx-4 max-sm:px-4" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="flex h-10 shrink-0 items-center px-3 max-md:h-11">
          <span className="h-4 w-24 rounded skeleton-shimmer" />
        </span>
      ))}
    </div>
  );
}
