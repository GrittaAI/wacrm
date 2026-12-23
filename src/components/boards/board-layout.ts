/**
 * Width of one board column, shared by the Opportunity board, every other
 * board and the loading shimmer so they line up. Phones: most of the
 * screen, so the next column peeks in. Laptops: columns share the row,
 * so six fit side by side at 1440px with the menu open; more scroll.
 */
export const BOARD_COLUMN_WIDTH =
  "w-[85vw] min-w-[248px] max-w-[300px] shrink-0 lg:w-auto lg:min-w-[176px] lg:max-w-none lg:flex-1 lg:basis-[240px] lg:shrink";
