/**
 * Clients and admins on the chat site never see the name of the service
 * that links their WhatsApp (docs/DECISIONS.md, 2026-12-23: "The chat site
 * offers one option, Connect your WhatsApp"). Text that can reach the
 * browser goes through this first: an error the WhatsApp server sent back,
 * a failure reason saved on a message, a toast's detail.
 *
 * Logs keep the raw text, so callers log before they pass it on.
 */
export function connectorNeutral(text: string): string {
  return (
    text
      // Addresses and host names: the server's own name can carry the brand.
      .replace(/https?:\/\/[^\s'"<>)]+/gi, 'the server')
      .replace(/\b[\w-]*waha[\w-]*(?:\.[\w-]+)+\b/gi, 'the server')
      // Plan names and setting names.
      .replace(/\bWAHA[_ ]?(?:Plus|Core)\b/gi, 'a larger server plan')
      .replace(/\bWAHA_[A-Z_]+\b/g, 'a site setting')
      .replace(/\bWhatsApp HTTP API\b/gi, 'WhatsApp connection')
      .replace(/\bWAHA\b/gi, 'WhatsApp connection')
  )
}
