/** True while a member's out-of-office end time is still ahead. */
export function isOutOfOffice(until: string | null | undefined, now: number): boolean {
  if (!until) return false
  const t = Date.parse(until)
  return Number.isFinite(t) && t > now
}
