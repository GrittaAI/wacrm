import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import {
  renderEmail,
  type EmailTemplate,
  type RenderedEmail,
} from './template';

/**
 * Outbound email through Amazon SES (API v2).
 *
 * The sender is always `EMAIL_FROM` (an address on the verified
 * `grittaai.com` identity, optionally with a display name:
 * `Gritta AI <no-reply@grittaai.com>`), so feature code can't send as
 * an arbitrary domain. While the account is in the SES sandbox, mail
 * only reaches verified recipient addresses.
 */

interface EmailConfig {
  from: string;
  replyTo?: string;
  region?: string;
}

function readConfig(): EmailConfig {
  const from = process.env.EMAIL_FROM;
  if (!from) {
    throw new Error('EMAIL_FROM must be set to send email.');
  }
  return {
    from,
    replyTo: process.env.EMAIL_REPLY_TO || undefined,
    region: process.env.AWS_REGION,
  };
}

let cached: { client: SESv2Client; config: EmailConfig } | undefined;

function getEmail() {
  if (!cached) {
    const config = readConfig();
    cached = { client: new SESv2Client({ region: config.region }), config };
  }
  return cached;
}

/** For tests: drop the cached client so a new config/mocked client is picked up. */
export function resetEmailForTests(client?: SESv2Client) {
  cached = client ? { client, config: readConfig() } : undefined;
}

export class InvalidEmailAddressError extends Error {
  constructor(address: string) {
    super(`Not a valid email address: ${JSON.stringify(address)}`);
    this.name = 'InvalidEmailAddressError';
  }
}

// Deliberately simple: one @, no whitespace or control characters (which
// also rules out header injection), a dot in the domain.
const ADDRESS_RE =
  /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;

function checkAddresses(value: string | string[]): string[] {
  const list = Array.isArray(value) ? value : [value];
  if (list.length === 0) throw new InvalidEmailAddressError('');
  for (const address of list) {
    if (!ADDRESS_RE.test(address)) throw new InvalidEmailAddressError(address);
  }
  return list;
}

export interface SendEmailInput extends RenderedEmail {
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string | string[];
  /** SES message tags (name → value) for filtering bounce / delivery events. */
  tags?: Record<string, string>;
}

/** Send one email; resolves to SES's message id. */
export async function sendEmail(
  input: SendEmailInput
): Promise<{ messageId: string }> {
  const { client, config } = getEmail();
  const to = checkAddresses(input.to);
  const cc = input.cc ? checkAddresses(input.cc) : undefined;
  const bcc = input.bcc ? checkAddresses(input.bcc) : undefined;
  const replyTo = input.replyTo ?? config.replyTo;

  const res = await client.send(
    new SendEmailCommand({
      FromEmailAddress: config.from,
      Destination: {
        ToAddresses: to,
        ...(cc ? { CcAddresses: cc } : {}),
        ...(bcc ? { BccAddresses: bcc } : {}),
      },
      ...(replyTo ? { ReplyToAddresses: checkAddresses(replyTo) } : {}),
      Content: {
        Simple: {
          Subject: {
            Data: input.subject.replace(/[\r\n]+/g, ' ').trim(),
            Charset: 'UTF-8',
          },
          Body: {
            Html: { Data: input.html, Charset: 'UTF-8' },
            Text: { Data: input.text, Charset: 'UTF-8' },
          },
        },
      },
      ...(input.tags
        ? {
            EmailTags: Object.entries(input.tags).map(([Name, Value]) => ({
              Name,
              Value,
            })),
          }
        : {}),
    })
  );
  if (!res.MessageId)
    throw new Error('SES accepted the email without a message id');
  return { messageId: res.MessageId };
}

/** Render `template` with `params` and send it. */
export async function sendTemplatedEmail<P>(
  template: EmailTemplate<P>,
  params: P,
  options: Omit<SendEmailInput, keyof RenderedEmail>
): Promise<{ messageId: string }> {
  return sendEmail({ ...options, ...renderEmail(template, params) });
}
