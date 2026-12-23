// ============================================================
// Where inbound media bytes come from, per provider.
//
// Meta delivers a media *id*: we ask the Graph API for a short-lived
// download URL, then download it with the access token.
//
// WAHA delivers a direct file URL on its own server (/api/files/...)
// that needs the WAHA API key. There is no Meta-style proxy for it, and
// WAHA deletes its files after a while, so WAHA media is always mirrored
// into Supabase Storage — the account's "mirror inbound media" switch
// only applies to Meta.
// ============================================================

import { downloadMedia, getMediaUrl } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import { wahaDownloadMedia } from '@/lib/whatsapp/waha-api'
import { providerOf, type WhatsAppConfigLike } from '@/lib/whatsapp/provider'

/** A media reference as it appears on an inbound message. */
export interface InboundMediaRef {
  /** Provider media id (Meta) or a short stable id (WAHA). Used in file names. */
  id: string
  /** Direct download URL. Set by non-Meta providers; Meta resolves it from `id`. */
  url?: string
  mime_type?: string
}

export interface InboundMediaSource {
  /** Human label for logs. */
  label: string
  /** Credential handed to `download` (Meta access token / WAHA API key). */
  credential: string
  /** True when media must be mirrored regardless of the account setting. */
  alwaysMirror: boolean
  resolve(
    media: InboundMediaRef
  ): Promise<{ url: string; mimeType: string; fileSize: number | null }>
  download(args: {
    downloadUrl: string
    accessToken: string
  }): Promise<{ buffer: Buffer; contentType: string }>
  /** URL to store when mirroring is off or fails; null when there is none. */
  fallbackUrl(mediaId: string): string | null
}

export function metaMediaSource(accessToken: string): InboundMediaSource {
  return {
    label: 'Meta',
    credential: accessToken,
    alwaysMirror: false,
    resolve: (media) => getMediaUrl({ mediaId: media.id, accessToken }),
    download: downloadMedia,
    fallbackUrl: (mediaId) => `/api/whatsapp/media/${mediaId}`,
  }
}

export function wahaMediaSource(apiKey: string): InboundMediaSource {
  return {
    label: 'WAHA',
    credential: apiKey,
    alwaysMirror: true,
    resolve: async (media) => {
      if (!media.url) throw new Error('The media has no download link')
      return {
        url: media.url,
        mimeType: media.mime_type || 'application/octet-stream',
        fileSize: null,
      }
    },
    download: ({ downloadUrl, accessToken }) =>
      wahaDownloadMedia({ url: downloadUrl, apiKey: accessToken }),
    fallbackUrl: () => null,
  }
}

/** Build the media source for a whatsapp_config row. */
export function inboundMediaSourceForConfig(
  config: WhatsAppConfigLike
): InboundMediaSource {
  const credential = config.access_token ? decrypt(config.access_token) : ''
  return providerOf(config) === 'waha'
    ? wahaMediaSource(credential)
    : metaMediaSource(credential)
}
