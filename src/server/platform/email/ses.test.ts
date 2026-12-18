import { SendEmailCommand, type SESv2Client } from '@aws-sdk/client-sesv2';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  InvalidEmailAddressError,
  resetEmailForTests,
  sendEmail,
  sendTemplatedEmail,
} from './ses';
import { defineEmailTemplate, escapeHtml, renderEmail } from './template';

function fakeClient(result: unknown = { MessageId: 'msg-1' }) {
  const send = vi.fn(async (...args: unknown[]) => (void args, result));
  resetEmailForTests({ send } as unknown as SESv2Client);
  return send;
}

beforeEach(() => {
  process.env.EMAIL_FROM = 'Gritta AI <no-reply@grittaai.com>';
  delete process.env.EMAIL_REPLY_TO;
});

const welcome = defineEmailTemplate<{ name: string; url: string }>({
  subject: ({ name }) => `Welcome,\r\n${name}`,
  html: ({ name, url }) =>
    `<p>Hi ${escapeHtml(name)}</p><a href="${escapeHtml(url)}">Open</a>`,
  text: ({ name, url }) => `Hi ${name}\n${url}`,
});

describe('sendEmail', () => {
  it('sends a simple UTF-8 message from EMAIL_FROM', async () => {
    const send = fakeClient();
    const res = await sendEmail({
      to: 'coach@example.com',
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
      tags: { kind: 'test' },
    });
    expect(res).toEqual({ messageId: 'msg-1' });
    const cmd = send.mock.calls[0][0] as SendEmailCommand;
    expect(cmd).toBeInstanceOf(SendEmailCommand);
    expect(cmd.input).toEqual({
      FromEmailAddress: 'Gritta AI <no-reply@grittaai.com>',
      Destination: { ToAddresses: ['coach@example.com'] },
      Content: {
        Simple: {
          Subject: { Data: 'Hello', Charset: 'UTF-8' },
          Body: {
            Html: { Data: '<p>Hi</p>', Charset: 'UTF-8' },
            Text: { Data: 'Hi', Charset: 'UTF-8' },
          },
        },
      },
      EmailTags: [{ Name: 'kind', Value: 'test' }],
    });
  });

  it('uses EMAIL_REPLY_TO unless the caller sets one', async () => {
    process.env.EMAIL_REPLY_TO = 'support@grittaai.com';
    const send = fakeClient();
    await sendEmail({ to: 'a@b.co', subject: 's', html: 'h', text: 't' });
    await sendEmail({
      to: 'a@b.co',
      replyTo: 'coach@b.co',
      subject: 's',
      html: 'h',
      text: 't',
    });
    expect(
      (send.mock.calls[0][0] as SendEmailCommand).input.ReplyToAddresses
    ).toEqual(['support@grittaai.com']);
    expect(
      (send.mock.calls[1][0] as SendEmailCommand).input.ReplyToAddresses
    ).toEqual(['coach@b.co']);
  });

  it.each(['not-an-email', 'a@b.co\r\nBcc: x@y.z', 'a b@c.de', ''])(
    'refuses the address %j before calling SES',
    async (to) => {
      const send = fakeClient();
      await expect(
        sendEmail({ to, subject: 's', html: 'h', text: 't' })
      ).rejects.toThrow(InvalidEmailAddressError);
      expect(send).not.toHaveBeenCalled();
    }
  );

  it('fails clearly without EMAIL_FROM', async () => {
    delete process.env.EMAIL_FROM;
    resetEmailForTests();
    await expect(
      sendEmail({ to: 'a@b.co', subject: 's', html: 'h', text: 't' })
    ).rejects.toThrow(/EMAIL_FROM/);
  });
});

describe('templates', () => {
  it('renders all three parts, escaping HTML and flattening the subject', () => {
    expect(
      renderEmail(welcome, { name: '<Asha & co>', url: 'https://x.y/?a=1&b=2' })
    ).toEqual({
      subject: 'Welcome, <Asha & co>',
      html: '<p>Hi &lt;Asha &amp; co&gt;</p><a href="https://x.y/?a=1&amp;b=2">Open</a>',
      text: 'Hi <Asha & co>\nhttps://x.y/?a=1&b=2',
    });
  });

  it('sendTemplatedEmail renders then sends', async () => {
    const send = fakeClient();
    await sendTemplatedEmail(
      welcome,
      { name: 'Asha', url: 'https://crm.grittaai.com' },
      { to: ['asha@example.com'] }
    );
    const input = (send.mock.calls[0][0] as SendEmailCommand).input;
    expect(input.Content?.Simple?.Subject?.Data).toBe('Welcome, Asha');
    expect(input.Destination?.ToAddresses).toEqual(['asha@example.com']);
  });
});
