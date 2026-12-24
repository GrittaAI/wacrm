/**
 * Lets only the newest of several overlapping requests land. Each
 * request takes a ticket with begin(); when its reply arrives it checks
 * isCurrent() and drops the reply if a newer request has started since,
 * or if invalidate() was called (the account changed, the screen went
 * away). A slow reply for an old account can't overwrite a new one.
 */
export interface LatestRequest {
  /** Starts a request; the returned check is true while it is still the newest. */
  begin(): () => boolean;
  /** Makes every request already started stale. */
  invalidate(): void;
}

export function createLatestRequest(): LatestRequest {
  let current = 0;
  return {
    begin() {
      const ticket = ++current;
      return () => ticket === current;
    },
    invalidate() {
      current++;
    },
  };
}
