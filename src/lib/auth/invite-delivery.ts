// ============================================================
// Invite delivery over WhatsApp.
//
// When an admin invites a teammate they give the teammate's WhatsApp
// number, and the invite link is sent to that number from the
// account's own connected WhatsApp: the WAHA session (WhatsApp Web)
// or the Meta Cloud API number, whichever `whatsapp_config` says.
//
// Delivery is best effort. The invite row is created first and the
// link is always returned to the admin, so a failed send (no WhatsApp
// connected, WAHA session down, Meta rejecting the number) never costs
// them the link: the dialog shows why and offers a direct chat link.
//
// Meta note: the Cloud API delivers free-form text only inside the
// 24-hour customer service window, so a teammate who has never
// messaged the business number may not receive it even when Meta
// accepts the request. The dialog says so for Meta accounts.
// ============================================================

import { channelForConfig } from "@/lib/whatsapp/channel";
import { providerOf, type WhatsAppProvider } from "@/lib/whatsapp/provider";

export interface InviteDelivery {
  /** True when the provider accepted the message. */
  sent: boolean;
  /** Which provider carried (or would have carried) the message. */
  provider: WhatsAppProvider | null;
  /** Why it was not sent, for the admin. */
  error?: string;
  /** Machine reason, so the UI can pick its own copy. */
  reason?: "not_connected" | "send_failed";
}

// A loose shape for the Supabase client so this stays testable
// without dragging in the generated DB types.
interface ConfigQuery {
  from(table: "whatsapp_config"): {
    select(cols: string): {
      eq(col: string, val: string): {
        maybeSingle(): PromiseLike<{
          data: Record<string, unknown> | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
}

export async function sendInviteOverWhatsApp(args: {
  db: unknown;
  accountId: string;
  /** Digits only, international form (from `parseInternationalPhone`). */
  to: string;
  text: string;
  /** Injectable for tests. */
  channelFor?: typeof channelForConfig;
}): Promise<InviteDelivery> {
  const db = args.db as ConfigQuery;
  const { data: config, error } = await db
    .from("whatsapp_config")
    .select("*")
    .eq("account_id", args.accountId)
    .maybeSingle();

  if (error || !config || !config.access_token) {
    return { sent: false, provider: null, reason: "not_connected" };
  }

  const provider = providerOf(config as { provider?: string | null });
  try {
    const channel = (args.channelFor ?? channelForConfig)(
      config as unknown as Parameters<typeof channelForConfig>[0],
      undefined,
      { accountId: args.accountId },
    );
    await channel.sendText({ to: args.to, text: args.text });
    return { sent: true, provider };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[invite-delivery] WhatsApp send failed:", message);
    return { sent: false, provider, reason: "send_failed", error: message };
  }
}
