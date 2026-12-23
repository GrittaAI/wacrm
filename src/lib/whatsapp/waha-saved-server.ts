// ============================================================
// The WAHA server already saved in the database, for a site whose
// deployment doesn't name one.
//
// Before WAHA moved to the deployment (waha-deploy.ts), the owner typed
// the server address and key in Settings and both were saved on the
// account's whatsapp_config row (the key encrypted in access_token).
// When WAHA_BASE_URL is empty, the chat site reuses that saved server
// so nobody has to copy the key into the hosting settings.
//
// Rules:
//   - Only rows whose saved key decrypts with this site's
//     ENCRYPTION_KEY count, so a row the site didn't save itself is
//     ignored.
//   - All counted rows must name the same server. If they name more
//     than one, the site can't tell which is meant and uses none, so
//     whoever deploys it sets WAHA_BASE_URL.
//   - The key never leaves the server: it is not logged, not returned
//     to the browser, and only passed to the WAHA calls.
//   - The most recently saved key wins. Each new link copies the key
//     onto its own row, so after rotating the key on the WAHA server,
//     set WAHA_API_KEY (or relink once) so stale copies stop winning.
//   - Every saved row is trusted as the site's own server. On a site
//     where coaches once typed their own servers, set WAHA_BASE_URL or
//     WAHA_ALLOWED_HOSTS instead.
//
// sessionsTakenOn() lists the session names other accounts already use
// on a server, so a new account never takes over another account's
// linked phone (WAHA Core allows only one session, "default").
// ============================================================

import { createSystemDataClient } from '@/lib/data/server'
import { decrypt } from './encryption'
import { normalizeWahaBaseUrl } from './waha-api'
import type { WahaDeploySettings } from './waha-deploy'

type SystemClient = ReturnType<typeof createSystemDataClient>

interface SavedRow {
  account_id: string
  waha_base_url: string | null
  waha_session: string | null
  access_token: string | null
  updated_at: string | null
}

async function loadSavedRows(client: SystemClient): Promise<SavedRow[]> {
  const { data, error } = await client
    .from('whatsapp_config')
    .select('account_id, waha_base_url, waha_session, access_token, updated_at')
    .eq('provider', 'waha')
    .not('waha_base_url', 'is', null)
  if (error) throw new Error(`Could not read saved WhatsApp servers: ${error.message}`)
  return (data ?? []) as SavedRow[]
}

function normalized(raw: string | null): string | null {
  if (!raw) return null
  try {
    return normalizeWahaBaseUrl(raw)
  } catch {
    return null
  }
}

/**
 * Pick the one saved server from the rows: null when there is none,
 * when no saved key can be read, or when rows name different servers.
 * Pure, so it can be tested without a database.
 */
export function pickSavedWahaServer(
  rows: SavedRow[],
  decryptKey: (stored: string) => string = decrypt
): WahaDeploySettings | null {
  const usable: { baseUrl: string; apiKey: string; updatedAt: number }[] = []
  for (const row of rows) {
    const baseUrl = normalized(row.waha_base_url)
    if (!baseUrl || !row.access_token) continue
    let apiKey: string
    try {
      apiKey = decryptKey(row.access_token).trim()
    } catch {
      continue
    }
    if (!apiKey) continue
    const t = row.updated_at ? Date.parse(row.updated_at) : 0
    usable.push({ baseUrl, apiKey, updatedAt: Number.isNaN(t) ? 0 : t })
  }
  if (usable.length === 0) return null
  const servers = new Set(usable.map((u) => u.baseUrl))
  if (servers.size !== 1) return null
  // The most recently saved key is the one most likely still in use.
  usable.sort((a, b) => b.updatedAt - a.updatedAt)
  return { baseUrl: usable[0].baseUrl, apiKey: usable[0].apiKey }
}

/** The saved server, or null (see pickSavedWahaServer). */
export async function savedWahaServer(
  client: SystemClient = createSystemDataClient()
): Promise<WahaDeploySettings | null> {
  return pickSavedWahaServer(await loadSavedRows(client))
}

/** Session names that accounts other than `accountId` use on `baseUrl`. */
export function pickSessionsTakenOn(
  rows: SavedRow[],
  baseUrl: string,
  accountId: string
): Set<string> {
  const target = normalized(baseUrl)
  const taken = new Set<string>()
  for (const row of rows) {
    if (row.account_id === accountId || !row.waha_session) continue
    if (normalized(row.waha_base_url) === target) taken.add(row.waha_session)
  }
  return taken
}

export async function sessionsTakenOn(
  baseUrl: string,
  accountId: string,
  client: SystemClient = createSystemDataClient()
): Promise<Set<string>> {
  return pickSessionsTakenOn(await loadSavedRows(client), baseUrl, accountId)
}

/** WAHA Core's refusal of any session but "default". */
export function isSingleSessionRefusal(message: string): boolean {
  return /only\s+['"]?default['"]?\s+session|waha\s*plus/i.test(message)
}

// Shown to clients, so it names no connector or plan (docs/DECISIONS.md).
export const WAHA_SERVER_FULL_MESSAGE =
  'This site can link only one WhatsApp number right now, and that number is already linked. ' +
  'Please contact support to link another number.'
