import { isWahaEnabled } from './waha-enabled'

/**
 * CODE-LEVEL SWITCH. Read docs/DECISIONS.md, 2026-12-23 ("The chat site
 * offers one option, Connect your WhatsApp"), before changing it.
 *
 * false (now): where QR linking is on (NEXT_PUBLIC_WAHA_ENABLED=true, the
 *   chat site), Settings → WhatsApp shows one option, "Connect your
 *   WhatsApp", with no provider picker for anyone, owner included, and
 *   the server refuses to save the official Cloud API settings.
 * true: brings back the owner-only picker with both options on that site,
 *   for when the official WhatsApp Cloud API is approved.
 *
 * Sites where QR linking is off (crm.grittaai.com) keep the Cloud API
 * form either way.
 */
export const OFFER_CLOUD_API_ON_QR_SITES = false

/** Whether this site lets anyone set up the official Cloud API. */
export function cloudApiOffered(): boolean {
  return !isWahaEnabled() || OFFER_CLOUD_API_ON_QR_SITES
}

export const CLOUD_API_NOT_OFFERED_MESSAGE =
  'This site connects WhatsApp by QR code. Use Connect your WhatsApp in Settings.'
