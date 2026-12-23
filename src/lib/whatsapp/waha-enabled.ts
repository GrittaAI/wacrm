/**
 * Whether this deployment offers WAHA (WhatsApp Web) as a provider.
 *
 * Off unless NEXT_PUBLIC_WAHA_ENABLED is "true". The deployment Meta
 * reviews (crm.grittaai.com) leaves it off, so Settings shows only the
 * official Cloud API and the WAHA setup routes refuse requests. The
 * client deployment turns it on. NEXT_PUBLIC_ so the same value is
 * inlined into the browser bundle and the server at build time.
 *
 * Accounts already on WAHA keep sending and receiving either way: this
 * only gates choosing and configuring WAHA.
 */
export function isWahaEnabled(): boolean {
  return process.env.NEXT_PUBLIC_WAHA_ENABLED === 'true'
}

export const WAHA_DISABLED_MESSAGE = 'Linking WhatsApp by QR code is not available on this site.'
