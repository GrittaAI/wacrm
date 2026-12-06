-- ============================================================
-- 061_whatsapp_provider
--
-- Lets an account choose which provider carries its WhatsApp traffic:
--   - 'meta'  the official WhatsApp Cloud API (every existing row)
--   - 'waha'  a self-hosted WAHA server (unofficial; WhatsApp Web
--             logged in as a linked device by QR scan)
--
-- The row stays one-per-account. For a WAHA row the existing columns
-- are reused so the rest of the app needs no special cases:
--   - phone_number_id  holds a random routing key 'waha_<32 hex>'. The
--                      WAHA webhook URL ends in it, and the shared
--                      inbound pipeline resolves the account through it
--                      exactly as it does a Meta phone number id.
--   - access_token     holds the encrypted WAHA API key.
--   - verify_token     stays NULL (Meta-only handshake).
-- New columns hold what only WAHA needs.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'meta';

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS waha_base_url TEXT,
  ADD COLUMN IF NOT EXISTS waha_session TEXT,
  ADD COLUMN IF NOT EXISTS waha_webhook_secret TEXT,
  ADD COLUMN IF NOT EXISTS waha_phone TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_config_provider_check'
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_provider_check
      CHECK (provider IN ('meta', 'waha'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_config_waha_fields_check'
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_waha_fields_check
      CHECK (
        provider <> 'waha'
        OR (waha_base_url IS NOT NULL
            AND waha_session IS NOT NULL
            AND waha_webhook_secret IS NOT NULL)
      );
  END IF;
END $$;

COMMENT ON COLUMN whatsapp_config.provider IS
  'Which provider carries this account''s WhatsApp traffic: meta (official '
  'Cloud API) or waha (self-hosted WAHA, unofficial).';
COMMENT ON COLUMN whatsapp_config.waha_base_url IS
  'WAHA only. Root URL of the WAHA server as reached from the wacrm server.';
COMMENT ON COLUMN whatsapp_config.waha_session IS
  'WAHA only. Session name on the WAHA server.';
COMMENT ON COLUMN whatsapp_config.waha_webhook_secret IS
  'WAHA only. Encrypted HMAC key WAHA signs webhooks with (SHA-512).';
COMMENT ON COLUMN whatsapp_config.waha_phone IS
  'WAHA only. The linked phone number, filled in once the QR code is scanned.';
