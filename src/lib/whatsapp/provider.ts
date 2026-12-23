// ============================================================
// WhatsApp provider selection.
//
// Each account's whatsapp_config row says which provider carries its
// WhatsApp traffic (migration 061):
//   - 'meta': the official WhatsApp Cloud API (default)
//   - 'waha': a self-hosted WAHA server (unofficial, WhatsApp Web)
// ============================================================

export const WHATSAPP_PROVIDERS = ['meta', 'waha'] as const
export type WhatsAppProvider = (typeof WHATSAPP_PROVIDERS)[number]

/** The whatsapp_config columns provider code reads. */
export interface WhatsAppConfigLike {
  provider?: string | null
  phone_number_id: string
  /** Encrypted. Meta access token, or the WAHA API key. */
  access_token: string
  waha_base_url?: string | null
  waha_session?: string | null
}

export function providerOf(config: { provider?: string | null } | null | undefined): WhatsAppProvider {
  return config?.provider === 'waha' ? 'waha' : 'meta'
}

/** Prefix of the routing key stored in phone_number_id for WAHA rows. */
export const WAHA_ROUTING_PREFIX = 'waha_'

export function isWahaRoutingKey(value: string): boolean {
  return /^waha_[a-f0-9]{32}$/.test(value)
}

/**
 * A feature the account's provider can't do — e.g. message templates on
 * WAHA. Callers map it to a 400 with this message.
 */
export class ProviderUnsupportedError extends Error {
  readonly provider: WhatsAppProvider
  readonly feature: string
  constructor(provider: WhatsAppProvider, feature: string, message?: string) {
    super(
      message ??
        (provider === 'waha'
          ? // Names no connector and offers no switch (docs/DECISIONS.md).
            `${feature} ${feature.endsWith('s') ? 'are' : 'is'} not available with this WhatsApp connection yet.`
          : `${feature} ${feature.endsWith('s') ? 'are' : 'is'} not available with the WhatsApp Cloud API.`)
    )
    this.name = 'ProviderUnsupportedError'
    this.provider = provider
    this.feature = feature
  }
}
