/** Column-shaped shimmer shown while a board's cards load. Shapes only, no text. */
export function BoardSkeleton({ columns = 6 }: { columns?: number }) {
  return (
    <div className="flex gap-3 overflow-hidden" aria-hidden data-testid="board-skeleton">
      {Array.from({ length: columns }, (_, i) => (
        <div key={i} className="h-72 min-w-[240px] flex-1 skeleton-shimmer rounded-xl border border-border" />
      ))}
    </div>
  );
}
