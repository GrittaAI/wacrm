import { describe, expect, it, vi } from 'vitest'
import {
  adReferralFrom,
  repointWahaMediaUrl,
  shortWahaId,
  translateWahaEvent,
  type TranslateContext,
} from './waha-translate'

const ctx = (over: Partial<TranslateContext> = {}): TranslateContext => ({
  routingKey: 'waha_0123456789abcdef0123456789abcdef',
  baseUrl: 'http://waha:3000',
  resolveLid: vi.fn(async () => null),
  ...over,
})

const ME = { id: '15550001111@c.us', pushName: 'Shop' }

function msgEvent(payload: Record<string, unknown>) {
  return { event: 'message', session: 'default', timestamp: 1_700_000_000_123, me: ME, payload }
}

describe('translateWahaEvent — message', () => {
  it('maps a text message to Meta shape, routed by the account key', async () => {
    const body = await translateWahaEvent(
      msgEvent({
        id: 'false_919876543210@c.us_ABC123',
        timestamp: 1_700_000_000,
        from: '919876543210@c.us',
        fromMe: false,
        body: 'Hello',
        _data: { notifyName: 'Asha' },
      }),
      ctx()
    )
    const value = body!.entry[0].changes[0].value
    expect(value.metadata).toEqual({
      display_phone_number: '15550001111',
      phone_number_id: 'waha_0123456789abcdef0123456789abcdef',
    })
    expect(value.contacts).toEqual([{ profile: { name: 'Asha' }, wa_id: '919876543210' }])
    expect(value.messages![0]).toMatchObject({
      id: 'false_919876543210@c.us_ABC123',
      from: '919876543210',
      timestamp: '1700000000',
      type: 'text',
      text: { body: 'Hello' },
    })
  })

  it('skips status updates, channels and notes to self', async () => {
    const base = { id: 'x_1', body: 'hi', from: '919876543210@c.us' }
    expect(await translateWahaEvent(msgEvent({ ...base, from: 'status@broadcast' }), ctx())).toBeNull()
    expect(await translateWahaEvent(msgEvent({ ...base, from: '123@newsletter' }), ctx())).toBeNull()
    expect(
      await translateWahaEvent(msgEvent({ ...base, fromMe: true, to: '15550001111@c.us' }), ctx())
    ).toBeNull()
  })

  it('stores messages typed on the phone as outbound, on the recipient chat', async () => {
    const body = await translateWahaEvent(
      {
        ...msgEvent({
          id: 'true_919876543210@c.us_OUT1',
          from: '15550001111@c.us',
          to: '919876543210@c.us',
          fromMe: true,
          body: 'Sent from my phone',
          _data: { notifyName: 'Shop' },
        }),
        event: 'message.any',
      },
      ctx()
    )
    const value = body!.entry[0].changes[0].value
    // The recipient is the contact; the business's own name is not used.
    expect(value.contacts).toEqual([{ profile: { name: undefined }, wa_id: '919876543210' }])
    expect(value.messages![0]).toMatchObject({
      from: '919876543210',
      text: { body: 'Sent from my phone' },
      wacrm: { outbound: true },
    })
  })

  it('keys group messages by the group, with the author name and no menu matching', async () => {
    const matchInteractive = vi.fn()
    const body = await translateWahaEvent(
      msgEvent({
        id: 'false_120363001@g.us_G1_111@lid',
        from: '120363001@g.us',
        participant: '111@lid',
        body: '1',
        _data: { notifyName: 'Ravi' },
      }),
      ctx({ matchInteractive, resolveGroupName: async () => 'Support team' })
    )
    const value = body!.entry[0].changes[0].value
    expect(value.contacts).toEqual([
      { profile: { name: 'Support team' }, wa_id: '', user_id: '120363001@g.us' },
    ])
    expect(value.messages![0]).toMatchObject({
      from: '',
      type: 'text',
      wacrm: { group: true, senderName: 'Ravi' },
    })
    expect(matchInteractive).not.toHaveBeenCalled()
  })

  it('marks imported history as historical', async () => {
    const body = await translateWahaEvent(
      msgEvent({ id: 'false_919876543210@c.us_H1', from: '919876543210@c.us', body: 'old' }),
      ctx({ historical: true })
    )
    expect(body!.entry[0].changes[0].value.messages![0].wacrm).toEqual({ historical: true })
  })

  it('resolves @lid senders to a phone, and drops them when WAHA cannot', async () => {
    const resolveLid = vi.fn(async (lid: string) => (lid === '111@lid' ? '919876543210@c.us' : null))
    const ok = await translateWahaEvent(
      msgEvent({ id: 'false_111@lid_A', from: '111@lid', body: 'hi' }),
      ctx({ resolveLid })
    )
    expect(ok!.entry[0].changes[0].value.messages![0].from).toBe('919876543210')
    const dropped = await translateWahaEvent(
      msgEvent({ id: 'false_222@lid_A', from: '222@lid', body: 'hi' }),
      ctx({ resolveLid })
    )
    expect(dropped).toBeNull()
  })

  it('maps media to its Meta type with a direct URL re-pointed at the configured server', async () => {
    const body = await translateWahaEvent(
      msgEvent({
        id: 'false_919876543210@c.us_IMG1',
        from: '919876543210@c.us',
        body: 'look',
        hasMedia: true,
        media: { url: 'http://localhost:3000/api/files/default/IMG1.jpeg', mimetype: 'image/jpeg' },
      }),
      ctx()
    )
    expect(body!.entry[0].changes[0].value.messages![0]).toMatchObject({
      type: 'image',
      image: {
        id: 'IMG1',
        mime_type: 'image/jpeg',
        caption: 'look',
        url: 'http://waha:3000/api/files/default/IMG1.jpeg',
      },
    })
  })

  it('maps documents, audio and stickers', async () => {
    const one = async (media: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      (await translateWahaEvent(
        msgEvent({ id: 'false_9198@c.us_M', from: '919876543210@c.us', hasMedia: true, media, ...extra }),
        ctx()
      ))!.entry[0].changes[0].value.messages![0]
    expect(
      await one({ url: 'http://x/api/files/a.pdf', mimetype: 'application/pdf', filename: 'a.pdf' })
    ).toMatchObject({ type: 'document', document: { filename: 'a.pdf' } })
    expect(await one({ url: 'http://x/f.oga', mimetype: 'audio/ogg; codecs=opus' })).toMatchObject({
      type: 'audio',
    })
    expect(
      await one({ url: 'http://x/s.webp', mimetype: 'image/webp' }, { _data: { type: 'sticker' } })
    ).toMatchObject({ type: 'sticker' })
  })

  it('reports undownloadable media and unknown content as unsupported, with a reason', async () => {
    const media = await translateWahaEvent(
      msgEvent({ id: 'false_9198@c.us_M', from: '919876543210@c.us', hasMedia: true, media: { error: 'expired' } }),
      ctx()
    )
    expect(media!.entry[0].changes[0].value.messages![0]).toMatchObject({
      type: 'unsupported',
      errors: [{ message: 'expired' }],
    })
    const empty = await translateWahaEvent(
      msgEvent({ id: 'false_9198@c.us_P', from: '919876543210@c.us', body: '' }),
      ctx()
    )
    expect(empty!.entry[0].changes[0].value.messages![0].type).toBe('unsupported')
  })

  it('turns a numbered answer to a pending menu into an interactive reply', async () => {
    const matchInteractive = vi.fn(async () => ({
      type: 'button_reply' as const,
      id: 'yes',
      title: 'Yes',
    }))
    const body = await translateWahaEvent(
      msgEvent({ id: 'false_9198@c.us_R', from: '919876543210@c.us', body: '1' }),
      ctx({ matchInteractive })
    )
    expect(matchInteractive).toHaveBeenCalledWith('919876543210', '1')
    expect(body!.entry[0].changes[0].value.messages![0]).toMatchObject({
      type: 'interactive',
      interactive: { type: 'button_reply', button_reply: { id: 'yes', title: 'Yes' } },
    })
  })

  it('links a quoted reply to our sent message id', async () => {
    const body = await translateWahaEvent(
      msgEvent({
        id: 'false_919876543210@c.us_R2',
        from: '919876543210@c.us',
        body: 'this one',
        replyTo: { id: 'QUOTED', participant: '15550001111@c.us' },
      }),
      ctx()
    )
    expect(body!.entry[0].changes[0].value.messages![0].context).toEqual({
      id: 'true_919876543210@c.us_QUOTED',
    })
  })
})

describe('translateWahaEvent — acks and reactions', () => {
  it('maps acks on our messages to Meta statuses', async () => {
    const ack = async (n: number, fromMe = true) =>
      translateWahaEvent(
        {
          event: 'message.ack',
          session: 'default',
          timestamp: 1_700_000_005_000,
          payload: { id: 'true_919876543210@c.us_OUT', to: '919876543210@c.us', fromMe, ack: n },
        },
        ctx()
      )
    expect((await ack(2))!.entry[0].changes[0].value.statuses![0]).toEqual({
      id: 'true_919876543210@c.us_OUT',
      status: 'delivered',
      timestamp: '1700000005',
      recipient_id: '919876543210',
      errors: undefined,
    })
    expect((await ack(3))!.entry[0].changes[0].value.statuses![0].status).toBe('read')
    expect((await ack(-1))!.entry[0].changes[0].value.statuses![0].status).toBe('failed')
    expect(await ack(0)).toBeNull()
    expect(await ack(2, false)).toBeNull()
  })

  it('maps a customer reaction to a Meta reaction message', async () => {
    const body = await translateWahaEvent(
      {
        event: 'message.reaction',
        session: 'default',
        payload: {
          id: 'false_919876543210@c.us_RX',
          from: '919876543210@c.us',
          fromMe: false,
          timestamp: 1_700_000_010,
          reaction: { text: '👍', messageId: 'true_919876543210@c.us_OUT' },
        },
      },
      ctx()
    )
    expect(body!.entry[0].changes[0].value.messages![0]).toMatchObject({
      type: 'reaction',
      reaction: { message_id: 'true_919876543210@c.us_OUT', emoji: '👍' },
    })
  })

  it('ignores events it does not handle', async () => {
    expect(await translateWahaEvent({ event: 'presence.update', session: 'default' }, ctx())).toBeNull()
  })
})

describe('helpers', () => {
  it('repoints WAHA media URLs at the configured base', () => {
    expect(repointWahaMediaUrl('http://localhost:3000/api/files/a.jpg?x=1', 'http://waha:3000/')).toBe(
      'http://waha:3000/api/files/a.jpg?x=1'
    )
    expect(repointWahaMediaUrl('/api/files/a.jpg', 'http://waha:3000')).toBe('http://waha:3000/api/files/a.jpg')
  })

  it('derives a short, file-name-safe id', () => {
    expect(shortWahaId('false_919876543210@c.us_3EB0A1B2C3')).toBe('3EB0A1B2C3')
    expect(shortWahaId('')).toBe('media')
  })
})

describe('Click-to-WhatsApp ads', () => {
  it('maps WhatsApp Web ctwaContext to a Meta referral on the first customer message', async () => {
    const body = await translateWahaEvent(
      msgEvent({
        id: 'false_919876543210@c.us_AD1',
        from: '919876543210@c.us',
        body: 'I saw your ad',
        _data: {
          ctwaContext: {
            sourceUrl: 'https://fb.me/abc',
            sourceId: '120200000000',
            sourceType: 'ad',
            title: 'Winter sale',
            description: '50% off',
          },
        },
      }),
      ctx()
    )
    expect(body!.entry[0].changes[0].value.messages![0].referral).toEqual({
      source_url: 'https://fb.me/abc',
      source_id: '120200000000',
      source_type: 'ad',
      headline: 'Winter sale',
      body: '50% off',
      thumbnail_url: undefined,
      ctwa_clid: undefined,
    })
  })

  it('ignores an empty ctwaContext', () => {
    expect(adReferralFrom({})).toBeUndefined()
    expect(adReferralFrom(null)).toBeUndefined()
  })
})
