import { cn } from '@/lib/utils';

/**
 * A shimmer placeholder shaped like the content it stands in for.
 * Give it the size of the real thing (`h-4 w-32`, `size-8 rounded-full`)
 * so nothing jumps when the data arrives. Never put text inside it.
 */
function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('skeleton-shimmer rounded-md', className)}
      {...props}
    />
  );
}

export { Skeleton };
