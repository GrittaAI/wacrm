/**
 * WAHA (WhatsApp HTTP API) client.
 *
 * WAHA is a self-hosted, unofficial WhatsApp API: it runs WhatsApp Web
 * inside a container and is logged in as a linked device of a phone by
 * scanning a QR code. https://waha.devlike.pro
 *
 * Mirrors `meta-api.ts`: every function takes one options object, throws
 * `WahaApiError` on a non-2xx response, and returns only what callers use.
 * Shapes follow WAHA's OpenAPI spec (checked against 2026.10.1).
 *
 * Every request carries the WAHA API key in `X-Api-Key`. Media URLs that
 * WAHA puts in webhooks need the same header.
 */

import { connectorNeutral } from './connector-wording'

const REQUEST_TIMEOUT_MS = 15_000
const DOWNLOAD_TIMEOUT_MS = 60_000

export interface WahaConnection {
  /** WAHA server root, e.g. http://localhost:3100 (no trailing slash). */
  baseUrl: string
  /** Value of WAHA_API_KEY on the WAHA server. Empty when it has none. */
  apiKey: string
  /** WAHA session name, e.g. "default". */
  session: string
}

export interface WahaSendResult {
  messageId: string
}

export type WahaSessionStatus =
  | 'STOPPED'
  | 'STARTING'
  | 'SCAN_QR_CODE'
  | 'PASSKEY_REQUIRED'
  | 'PASSKEY_CONFIRMATION_REQUIRED'
  | 'WORKING'
  | 'FAILED'

export interface WahaWebhookConfig {
  url: string
  events: string[]
  hmac?: { key: string } | null
  [key: string]: unknown
}

export interface WahaSessionInfo {
  name: string
  status: WahaSessionStatus
  me?: { id: string; pushName?: string; lid?: string } | null
  config?: { webhooks?: WahaWebhookConfig[] | null; [key: string]: unknown } | null
}

/** Events wacrm subscribes a WAHA session to. */
// 'message.any' (not 'message') so messages typed on the linked phone
// reach the inbox too; the translator tells them apart by `fromMe`.
export const WAHA_WEBHOOK_EVENTS = [
  'message.any',
  'message.ack',
  'message.reaction',
  'session.status',
] as const

export class WahaApiError extends Error {
  readonly httpStatus: number
  /** The raw text, for logs and for matching the server's refusals. */
  readonly upstream: string
  constructor(message: string, httpStatus: number, publicMessage?: string) {
    // The message can reach the browser, so it never names the connector.
    super(publicMessage ?? connectorNeutral(message))
    this.name = 'WahaApiError'
    this.httpStatus = httpStatus
    this.upstream = message
  }
}

/** Trim whitespace and trailing slashes; reject anything but http(s). */
export function normalizeWahaBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('The WhatsApp server URL is not valid')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('The WhatsApp server URL must start with http:// or https://')
  }
  return trimmed
}

/**
 * Decide whether wacrm may call a WAHA server at `baseUrl`.
 *
 * The WAHA URL is typed by an account admin and the wacrm server then
 * requests it, so without a check any tenant admin could make the server
 * probe internal addresses (SSRF), cloud metadata included. Rules:
 *
 *   - `WAHA_ALLOWED_HOSTS` (comma-separated hostnames, optionally with
 *     :port) set → the URL's host must be one of them. Recommended in
 *     production: list only your own WAHA server(s).
 *   - Link-local addresses (169.254.0.0/16, fe80::/10) and well-known
 *     cloud metadata hostnames are always refused.
 *   - Loopback, private and unique-local IP literals and `localhost` are
 *     refused in production unless `WAHA_ALLOW_PRIVATE_HOSTS=true`
 *     (e.g. Docker setups that reach WAHA by a private address).
 *
 * Hostnames are not resolved here, so this does not stop DNS tricks;
 * `WAHA_ALLOWED_HOSTS` is the strong control.
 */
export function assertWahaHostAllowed(
  baseUrl: string,
  env: Record<string, string | undefined> = process.env
): void {
  let parsed: URL
  try {
    parsed = new URL(baseUrl)
  } catch {
    throw new Error('The WhatsApp server URL is not valid')
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const hostPort = parsed.port ? `${host}:${parsed.port}` : host

  const allowList = (env.WAHA_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
  if (allowList.length > 0) {
    if (!allowList.includes(host) && !allowList.includes(hostPort)) {
      throw new Error('This WhatsApp server address is not allowed on this deployment.')
    }
    return
  }

  if (isLinkLocalOrMetadata(host)) {
    throw new Error('This WhatsApp server address is not allowed.')
  }
  const allowPrivate =
    env.WAHA_ALLOW_PRIVATE_HOSTS === 'true' || env.NODE_ENV !== 'production'
  if (!allowPrivate && isPrivateHost(host)) {
    throw new Error(
      'The WhatsApp server address points to a private network. Use a public address, or add it to the allowed hosts setting.'
    )
  }
}

function ipv4Parts(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  return parts.every((n) => n >= 0 && n <= 255) ? parts : null
}

function embeddedIpv4(host: string): number[] | null {
  // IPv4-mapped IPv6, e.g. ::ffff:169.254.169.254 or ::ffff:a9fe:a9fe
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host)
  if (dotted) return ipv4Parts(dotted[1])
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host)
  if (hex) {
    const hi = parseInt(hex[1], 16)
    const lo = parseInt(hex[2], 16)
    return [hi >> 8, hi & 255, lo >> 8, lo & 255]
  }
  return null
}

function isLinkLocalOrMetadata(host: string): boolean {
  if (host === 'metadata.google.internal' || host === 'metadata') return true
  const v4 = ipv4Parts(host) ?? embeddedIpv4(host)
  if (v4) return v4[0] === 169 && v4[1] === 254
  return /^fe[89ab][0-9a-f]:/.test(host)
}

function isPrivateHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  const v4 = ipv4Parts(host) ?? embeddedIpv4(host)
  if (v4) {
    const [a, b] = v4
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    )
  }
  return host === '::' || host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host)
}

function headers(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  const h: Record<string, string> = { Accept: 'application/json', ...extra }
  if (apiKey) h['X-Api-Key'] = apiKey
  return h
}

async function readError(response: Response): Promise<WahaApiError> {
  let message = `WAHA API error: ${response.status}`
  try {
    const data = (await response.json()) as { error?: unknown; message?: unknown }
    const detail = data.error ?? data.message
    // Cap what is passed back to the browser: enough to explain a WAHA
    // error, too little to relay another service's response body.
    if (typeof detail === 'string' && detail) message = `WAHA: ${detail.slice(0, 200)}`
    else if (Array.isArray(detail) && detail.length)
      message = `WAHA: ${detail.join('; ').slice(0, 200)}`
  } catch {
    // not JSON — keep the status message
  }
  if (response.status === 401) {
    return new WahaApiError(
      'WAHA rejected the API key (401). Check it matches WAHA_API_KEY on the WAHA server.',
      401,
      "WhatsApp linking isn't working on this site right now. Please contact support."
    )
  }
  return new WahaApiError(message, response.status)
}

async function request<T>(
  conn: Pick<WahaConnection, 'baseUrl' | 'apiKey'>,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<T> {
  try {
    assertWahaHostAllowed(conn.baseUrl)
  } catch (err) {
    throw new WahaApiError((err as Error).message, 400)
  }
  let response: Response
  try {
    response = await fetch(`${conn.baseUrl}${path}`, {
      method,
      headers: headers(
        conn.apiKey,
        body === undefined ? undefined : { 'Content-Type': 'application/json' }
      ),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    console.error(`[waha] could not reach ${conn.baseUrl}:`, reason)
    throw new WahaApiError(`Could not reach the WhatsApp server: ${reason}`, 0)
  }
  if (!response.ok) throw await readError(response)
  const text = await response.text()
  return (text ? JSON.parse(text) : {}) as T
}

const enc = encodeURIComponent

// ============================================================
// Ids
// ============================================================

/** Phone digits (or an existing chat id) → WAHA chat id `<digits>@c.us`. */
export function toWahaChatId(target: string): string {
  const t = target.trim()
  if (t.includes('@')) return t
  return `${t.replace(/\D/g, '')}@c.us`
}

/** `<digits>@c.us` / `<digits>@s.whatsapp.net` → digits; null for groups, lids, broadcasts. */
export function phoneFromWahaChatId(chatId: string | null | undefined): string | null {
  if (!chatId) return null
  const m = /^(\d{5,20})@(c\.us|s\.whatsapp\.net)$/.exec(chatId.trim())
  return m ? m[1] : null
}

/** Chat id inside a serialized message id `true|false_<chat>_<id>[_<participant>]`. */
export function chatIdFromWahaMessageId(messageId: string): string | null {
  const m = /^(?:true|false)_([^_]+@[^_]+)_/.exec(messageId)
  return m ? m[1] : null
}

/**
 * Pull the serialized message id out of a send response. WAHA returns a
 * WAMessage whose `id` is a string on current engines; older WEBJS builds
 * returned `{ _serialized }`, and NOWEB-style payloads carry a `key`.
 */
export function extractWahaMessageId(data: unknown): string {
  const d = data as {
    id?: unknown
    key?: { id?: string; remoteJid?: string; fromMe?: boolean }
  } | null
  if (d && typeof d.id === 'string' && d.id) return d.id
  if (d && d.id && typeof d.id === 'object') {
    const ser = (d.id as { _serialized?: unknown })._serialized
    if (typeof ser === 'string' && ser) return ser
  }
  if (d?.key?.id) {
    const remote = d.key.remoteJid ?? ''
    return remote ? `${d.key.fromMe ? 'true' : 'false'}_${remote}_${d.key.id}` : d.key.id
  }
  throw new WahaApiError('WAHA did not return a message id', 502)
}

// ============================================================
// Sessions
// ============================================================

/** Session details, or null when WAHA has no session by that name. */
export async function getWahaSession(conn: WahaConnection): Promise<WahaSessionInfo | null> {
  try {
    return await request<WahaSessionInfo>(conn, 'GET', `/api/sessions/${enc(conn.session)}`)
  } catch (err) {
    if (err instanceof WahaApiError && err.httpStatus === 404) return null
    throw err
  }
}

/**
 * Create the session (started) or update an existing one so it delivers
 * the events wacrm needs to `webhookUrl`, signed with `hmacKey`. Other
 * webhooks and settings already on the session are kept. A stopped or
 * failed session is started.
 */
export async function upsertWahaSession(
  args: WahaConnection & { webhookUrl: string; hmacKey: string }
): Promise<WahaSessionInfo> {
  const { webhookUrl, hmacKey, ...conn } = args
  const ours: WahaWebhookConfig = {
    url: webhookUrl,
    events: [...WAHA_WEBHOOK_EVENTS],
    hmac: { key: hmacKey },
  }
  const existing = await getWahaSession(conn)

  if (!existing) {
    return request<WahaSessionInfo>(conn, 'POST', '/api/sessions', {
      name: conn.session,
      start: true,
      config: { webhooks: [ours] },
    })
  }

  const config = { ...(existing.config ?? {}) }
  const others = (config.webhooks ?? []).filter((w) => w?.url !== webhookUrl)
  config.webhooks = [...others, ours]
  const updated = await request<WahaSessionInfo>(
    conn,
    'PUT',
    `/api/sessions/${enc(conn.session)}`,
    { config }
  )
  if (updated.status === 'STOPPED' || updated.status === 'FAILED') {
    return request<WahaSessionInfo>(conn, 'POST', `/api/sessions/${enc(conn.session)}/start`)
  }
  return updated
}

export async function restartWahaSession(conn: WahaConnection): Promise<WahaSessionInfo> {
  return request<WahaSessionInfo>(conn, 'POST', `/api/sessions/${enc(conn.session)}/restart`)
}

export async function logoutWahaSession(conn: WahaConnection): Promise<void> {
  await request(conn, 'POST', `/api/sessions/${enc(conn.session)}/logout`, {})
}

/** The QR code to scan, as a PNG data URL. Only valid while status is SCAN_QR_CODE. */
export async function getWahaQrDataUrl(conn: WahaConnection): Promise<string> {
  const data = await request<{ mimetype?: string; data?: string }>(
    conn,
    'GET',
    `/api/${enc(conn.session)}/auth/qr?format=image`
  )
  if (!data.data) throw new WahaApiError('WAHA returned no QR code', 502)
  return `data:${data.mimetype || 'image/png'};base64,${data.data}`
}

/** Phone chat id for a linked id (`…@lid`), or null when WAHA doesn't know it. */
/** Group subject, or null if WAHA can't say. */
export async function getWahaGroupName(
  conn: WahaConnection & { groupId: string }
): Promise<string | null> {
  try {
    const data = await request<{ name?: string | null; groupMetadata?: { subject?: string | null } | null }>(
      conn,
      'GET',
      `/api/${enc(conn.session)}/groups/${enc(conn.groupId)}`
    )
    return data.groupMetadata?.subject?.trim() || data.name?.trim() || null
  } catch {
    return null
  }
}

export interface WahaChatOverview {
  id: string
  name?: string | null
}

/** Most recent chats first. */
export async function listWahaChats(
  conn: WahaConnection & { limit: number }
): Promise<WahaChatOverview[]> {
  const data = await request<WahaChatOverview[]>(
    conn,
    'GET',
    `/api/${enc(conn.session)}/chats/overview?limit=${conn.limit}&offset=0`
  )
  return Array.isArray(data) ? data : []
}

/**
 * Latest messages of one chat (WAHA returns newest first). Media is not
 * downloaded: on the WEBJS engine fetching old media takes minutes per
 * chat, so history arrives as text with media placeholders.
 */
export async function getWahaChatMessages(
  conn: WahaConnection & { chatId: string; limit: number }
): Promise<Record<string, unknown>[]> {
  const data = await request<Record<string, unknown>[]>(
    conn,
    'GET',
    `/api/${enc(conn.session)}/chats/${enc(conn.chatId)}/messages?limit=${conn.limit}&downloadMedia=false`,
    undefined,
    DOWNLOAD_TIMEOUT_MS
  )
  return Array.isArray(data) ? data : []
}

export async function resolveWahaLid(
  conn: WahaConnection & { lid: string }
): Promise<string | null> {
  try {
    const data = await request<{ pn?: string | null }>(
      conn,
      'GET',
      `/api/${enc(conn.session)}/lids/${enc(conn.lid)}`
    )
    return data.pn || null
  } catch {
    return null
  }
}

// ============================================================
// Messages
// ============================================================

export async function wahaSendText(
  args: WahaConnection & { to: string; text: string; replyTo?: string }
): Promise<WahaSendResult> {
  const { to, text, replyTo, ...conn } = args
  const data = await request(conn, 'POST', '/api/sendText', {
    session: conn.session,
    chatId: toWahaChatId(to),
    text,
    reply_to: replyTo ?? null,
  })
  return { messageId: extractWahaMessageId(data) }
}

export type WahaMediaKind = 'image' | 'video' | 'document' | 'audio'

const DEFAULT_MIME: Record<WahaMediaKind, string> = {
  image: 'image/jpeg',
  video: 'video/mp4',
  audio: 'audio/ogg; codecs=opus',
  document: 'application/octet-stream',
}

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', '3gp': 'video/3gpp', mov: 'video/quicktime',
  ogg: 'audio/ogg', opus: 'audio/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', amr: 'audio/amr',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** WAHA needs a mimetype for remote files; guess it from the URL. */
export function guessWahaMimetype(kind: WahaMediaKind, url: string, filename?: string): string {
  const source = filename || (() => {
    try {
      return new URL(url).pathname
    } catch {
      return url
    }
  })()
  const ext = /\.([a-z0-9]+)$/i.exec(source)?.[1]?.toLowerCase()
  const byExt = ext ? EXT_MIME[ext] : undefined
  if (byExt && (kind === 'document' || byExt.startsWith(`${kind === 'audio' ? 'audio' : kind}/`))) {
    return byExt
  }
  return DEFAULT_MIME[kind]
}

export async function wahaSendMedia(
  args: WahaConnection & {
    to: string
    kind: WahaMediaKind
    url: string
    caption?: string
    filename?: string
    replyTo?: string
  }
): Promise<WahaSendResult> {
  const { to, kind, url, caption, filename, replyTo, ...conn } = args
  const file: Record<string, string> = {
    url,
    mimetype: guessWahaMimetype(kind, url, filename),
  }
  if (filename) file.filename = filename
  const base = {
    session: conn.session,
    chatId: toWahaChatId(to),
    file,
    reply_to: replyTo ?? null,
  }
  let data: unknown
  switch (kind) {
    case 'image':
      data = await request(conn, 'POST', '/api/sendImage', { ...base, caption })
      break
    case 'video':
      data = await request(conn, 'POST', '/api/sendVideo', { ...base, caption, convert: true })
      break
    case 'audio':
      // Sent as a voice note; WAHA converts other formats to OGG/Opus.
      data = await request(conn, 'POST', '/api/sendVoice', { ...base, convert: true })
      break
    default:
      data = await request(conn, 'POST', '/api/sendFile', { ...base, caption })
  }
  return { messageId: extractWahaMessageId(data) }
}

/** React to a message. An empty `reaction` removes it. */
export async function wahaSendReaction(
  args: WahaConnection & { messageId: string; reaction: string }
): Promise<void> {
  const { messageId, reaction, ...conn } = args
  await request(conn, 'PUT', '/api/reaction', {
    session: conn.session,
    messageId,
    reaction,
  })
}

/** Mark the chat read and show "typing…". Best-effort. */
export async function wahaStartTyping(args: WahaConnection & { to: string }): Promise<void> {
  const { to, ...conn } = args
  const chatId = toWahaChatId(to)
  await request(conn, 'POST', '/api/sendSeen', { session: conn.session, chatId })
  await request(conn, 'POST', '/api/startTyping', { session: conn.session, chatId })
}

/** Download a WAHA file URL (needs the API key). */
export async function wahaDownloadMedia(args: {
  url: string
  apiKey: string
}): Promise<{ buffer: Buffer; contentType: string }> {
  assertWahaHostAllowed(args.url)
  const response = await fetch(args.url, {
    headers: headers(args.apiKey, { Accept: '*/*' }),
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`WAHA media download failed: ${response.status}`)
  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get('content-type') || 'application/octet-stream',
  }
}
