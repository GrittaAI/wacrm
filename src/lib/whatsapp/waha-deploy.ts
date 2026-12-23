// ============================================================
// WAHA connection details from the deployment, not from Settings.
//
// The WhatsApp Web server (WAHA) is set up once by whoever deploys the
// chat site: its address and key live in the site's environment, so
// nobody signed in to the CRM can see or change them. Owners only link
// their phone by QR.
//
//   WAHA_BASE_URL          the WAHA server, as the CRM server reaches it
//   WAHA_API_KEY           the WAHA_API_KEY set on that server
//   WAHA_SESSION           optional fixed session name (WAHA Core has
//                          only "default"); unset = one session per
//                          account, named from the account id
//   WAHA_WEBHOOK_BASE_URL  optional address WAHA uses to reach the CRM
//                          (defaults to the site's own address)
//
// Accounts that were linked before this change keep the server and
// session saved on their row (copied once, when they were set up), so
// nothing existing breaks. A chat site whose hosting settings name no
// server reuses the one saved in the database (waha-saved-server.ts).
// ============================================================

import { normalizeWahaBaseUrl } from './waha-api'

export interface WahaDeploySettings {
  baseUrl: string
  apiKey: string
}

export class WahaNotDeployedError extends Error {
  constructor() {
    super("This site's WhatsApp server isn't set up yet. Whoever deploys the site adds it.")
  }
}

/** The deployment's WAHA server, or null when the site has none. */
export function wahaDeploySettings(
  env: Record<string, string | undefined> = process.env
): WahaDeploySettings | null {
  const raw = env.WAHA_BASE_URL?.trim()
  if (!raw) return null
  return { baseUrl: normalizeWahaBaseUrl(raw), apiKey: env.WAHA_API_KEY?.trim() ?? '' }
}

/** Session name for an account on the deployment's server. */
export function wahaSessionFor(
  accountId: string,
  env: Record<string, string | undefined> = process.env
): string {
  const fixed = env.WAHA_SESSION?.trim()
  if (fixed) return fixed
  return `acct_${accountId.replace(/-/g, '').slice(0, 24)}`
}
