import { describe, expect, it, vi } from "vitest";

import { sendInviteOverWhatsApp } from "./invite-delivery";

function dbWith(config: Record<string, unknown> | null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: config, error: null }),
        }),
      }),
    }),
  };
}

describe("sendInviteOverWhatsApp", () => {
  it("reports not_connected when the account has no WhatsApp config", async () => {
    const channelFor = vi.fn();
    const result = await sendInviteOverWhatsApp({
      db: dbWith(null),
      accountId: "acc",
      to: "919876543210",
      text: "hi",
      channelFor,
    });
    expect(result).toEqual({ sent: false, provider: null, reason: "not_connected" });
    expect(channelFor).not.toHaveBeenCalled();
  });

  it("sends through the WAHA channel when the account is on WAHA", async () => {
    const sendText = vi.fn().mockResolvedValue({ messageId: "m1" });
    const channelFor = vi.fn().mockReturnValue({ sendText });
    const result = await sendInviteOverWhatsApp({
      db: dbWith({ provider: "waha", access_token: "enc", phone_number_id: "waha_x" }),
      accountId: "acc",
      to: "919876543210",
      text: "join here",
      channelFor,
    });
    expect(result).toEqual({ sent: true, provider: "waha" });
    expect(sendText).toHaveBeenCalledWith({ to: "919876543210", text: "join here" });
  });

  it("returns the provider error instead of throwing when the send fails", async () => {
    const sendText = vi.fn().mockRejectedValue(new Error("Recipient not on WhatsApp"));
    const result = await sendInviteOverWhatsApp({
      db: dbWith({ provider: "meta", access_token: "enc", phone_number_id: "123" }),
      accountId: "acc",
      to: "919876543210",
      text: "join here",
      channelFor: vi.fn().mockReturnValue({ sendText }),
    });
    expect(result).toMatchObject({
      sent: false,
      provider: "meta",
      reason: "send_failed",
      error: "Recipient not on WhatsApp",
    });
  });
});
