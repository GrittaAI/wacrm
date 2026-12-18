import { uploadResumableMedia } from '@/lib/whatsapp/meta-api'
import { MEDIA_HEADER_SPECS, isMediaHeaderKind } from '@/lib/whatsapp/media-header-types'
import type { TemplatePayload } from '@/lib/whatsapp/template-validators'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { isStorageObjectUrl } from '@/lib/storage/object-url'
import { readStoredMedia } from '@/lib/storage/server'
import { getT } from '@/lib/i18n/translate'

/**
 * Meta requires an `example.header_handle` (from the Resumable Upload
 * API) to create/edit a template with a media header — IMAGE, VIDEO or
 * DOCUMENT alike. A plain public URL is not accepted at creation time
 * and fails with "Invalid parameter" (#230 for images, #562 for the
 * other two). This helper turns the template's `header_media_url`
 * (whether the user uploaded a file or pasted a link) into a handle and
 * writes it onto the payload, so both the upload path and the legacy URL
 * path actually succeed.
 *
 * No-op unless the header is a media header that has a URL but no handle
 * yet. Accepted formats and size ceilings per kind live in
 * `media-header-types.ts` and mirror Meta's Cloud API media reference.
 */

const t = getT('Validation.templates')

// One message for the SSRF-guard refusal and a genuinely unreachable
// host, across all three media kinds — see the guard comment below.
const unreachableMessage = () => t('headerUrlUnreachable')

interface Sample {
  bytes: Uint8Array
  contentType?: string | null
}

/**
 * A sample the user uploaded through the app lives in the account's
 * private bucket: read it from storage directly rather than over HTTP.
 * Another account's object (or no account to check against) reads as
 * unreachable, the same as a dead link.
 */
async function readStoredSample(url: string, accountId: string | undefined): Promise<Sample> {
  if (!accountId) throw new Error(unreachableMessage())
  const stored = await readStoredMedia(accountId, url).catch(() => null)
  if (!stored) throw new Error(unreachableMessage())
  return { bytes: stored.body, contentType: stored.contentType }
}

async function fetchSample(url: string, kind: string): Promise<Sample> {
  // SSRF guard: `header_media_url` is caller-supplied (any authenticated
  // member can submit a template) and the fetch below happens server-side,
  // so refuse any destination that resolves to a private / loopback /
  // link-local / reserved address. Same guard as the two other
  // outbound-fetch call sites (see lib/webhooks/ssrf.ts) — matching the
  // unreachable-host message keeps the failure from being an oracle.
  if (!(await isDeliverableUrl(url))) {
    throw new Error(unreachableMessage())
  }

  let res: Response
  try {
    res = await fetch(url, {
      // Do NOT follow redirects — a public URL could 3xx-bounce to an
      // internal address, defeating the guard above. Bound the request so
      // a hung host can't tie up the template-submit handler.
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new Error(unreachableMessage())
  }
  if (!res.ok) {
    throw new Error(t('headerUrlStatus', { kind, status: res.status }))
  }
  return {
    bytes: new Uint8Array(await res.arrayBuffer()),
    contentType: res.headers.get('content-type'),
  }
}

/**
 * `accountId` is the template's account; it is needed when the sample
 * was uploaded through the app (an app storage URL).
 */
export async function ensureMediaHeaderHandle(
  payload: TemplatePayload,
  accessToken: string,
  accountId?: string,
): Promise<void> {
  const kind = payload.header_type
  if (!isMediaHeaderKind(kind)) return
  if (payload.header_handle) return // already have one
  if (!payload.header_media_url) return // validator already requires url-or-handle

  const spec = MEDIA_HEADER_SPECS[kind]

  const appId = process.env.META_APP_ID
  if (!appId) {
    throw new Error(t('metaAppIdRequired'))
  }

  const sample = isStorageObjectUrl(payload.header_media_url)
    ? await readStoredSample(payload.header_media_url, accountId)
    : await fetchSample(payload.header_media_url, kind)

  const contentType = (sample.contentType || '').split(';')[0].trim().toLowerCase()
  if (contentType && !spec.mimeTypes.includes(contentType)) {
    throw new Error(t('headerWrongType', { kind, formats: spec.formats, contentType }))
  }

  const bytes = sample.bytes
  if (bytes.byteLength === 0) {
    throw new Error(t('headerEmpty', { kind }))
  }
  if (bytes.byteLength > spec.maxBytes) {
    throw new Error(
      t('headerTooLarge', {
        kind,
        size: (bytes.byteLength / 1024 / 1024).toFixed(1),
        max: spec.maxBytes / 1024 / 1024,
      }),
    )
  }

  // A sample served without a Content-Type is assumed to be the kind's
  // most common format (JPEG / MP4 / PDF).
  const mimeType = spec.mimeTypes.includes(contentType) ? contentType : spec.mimeTypes[0]
  const fileName = `header.${spec.extensions[mimeType]}`

  const { handle } = await uploadResumableMedia({
    appId,
    accessToken,
    fileName,
    mimeType,
    bytes,
  })
  payload.header_handle = handle
}
