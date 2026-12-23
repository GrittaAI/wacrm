/**
 * Clients and admins on the chat site never see the name of the service
 * that links their WhatsApp (docs/DECISIONS.md, 2026-12-23: "The chat site
 * offers one option, Connect your WhatsApp"). Text that can reach the
 * browser goes through this first: an error the WhatsApp server sent back,
 * a failure reason saved on a message, a toast's detail.
 *
 * Logs keep the raw text: WahaApiError keeps it in `upstream`, and callers
 * log that before they pass the message on.
 */
export function connectorNeutral(text: string): string {
  // The one-number plan's refusal reads as nonsense once reworded, so it
  // is replaced whole.
  if (/only\s+['"]?default['"]?\s+session/i.test(text)) {
    return 'This site can link only one WhatsApp number right now. Please contact support to link another number.'
  }
  return (
    text
      // Addresses and host names: the server's own name can carry the brand.
      .replace(/https?:\/\/[^\s'"<>)]+/gi, 'the server')
      .replace(/\b[\w-]*waha[\w-]*(?:\.[\w-]+)+\b/gi, 'the server')
      // Plan names and setting names.
      .replace(/\bWAHA[_ ]?Plus\b/gi, 'a larger server plan')
      .replace(/\bWAHA[_ ]?Core\b/gi, 'the current server plan')
      .replace(/\bwaha_[A-Za-z0-9]+\b/g, 'the connection')
      .replace(/\bWAHA_[A-Z_]+\b/g, 'a site setting')
      .replace(/\bWhatsApp HTTP API\b/gi, 'WhatsApp connection')
      .replace(/\bWAHA\b/gi, 'WhatsApp connection')
  )
}
