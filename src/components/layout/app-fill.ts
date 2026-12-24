// Full-height screens (the inbox) fill the app frame's <main> exactly:
// the room left under the top bar and any banner above the page. No
// 100vh math: on a phone 100vh is the height with the address bar
// hidden, so a 100vh screen ran past the bottom and hid the composer.
//
// How: the screen's root carries data-app-fill and APP_FILL_SCREEN.
// <main> (APP_FILL_MAIN) turns into a column only while such a screen
// is its direct child, so every other screen keeps plain block layout
// and scrolls inside <main> as before. See docs/DECISIONS.md.

/** On <main>: a column while a full-height screen is its child. */
export const APP_FILL_MAIN = "has-[>[data-app-fill]]:flex has-[>[data-app-fill]]:flex-col";

/**
 * On a full-height screen's root (with data-app-fill): takes the rest of
 * <main>, edge to edge (the negative margins undo <main>'s padding).
 * Under a banner it starts below the banner's own gap instead of being
 * pulled up over its bottom edge.
 */
export const APP_FILL_SCREEN =
  "-m-4 min-h-0 flex-1 sm:-m-6 [[data-shell-banners]:not(:empty)~&]:mt-0";

/**
 * On the shell's banner wrapper: on phone widths (below md), while a
 * full-height screen is under it, the banners run edge to edge right
 * under the top bar (the negative margins undo <main>'s padding), as one
 * compact strip each (their own `fill-banner:` classes, globals.css).
 */
export const APP_FILL_BANNERS =
  "max-md:[&:has(~[data-app-fill])]:-mx-4 max-md:[&:has(~[data-app-fill])]:-mt-4 sm:max-md:[&:has(~[data-app-fill])]:-mx-6 sm:max-md:[&:has(~[data-app-fill])]:-mt-6";
