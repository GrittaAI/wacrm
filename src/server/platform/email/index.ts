import 'server-only';

/**
 * Email module: the only way server code sends email.
 *
 *   sendEmail({ to, subject, html, text })        one message
 *   defineEmailTemplate({ subject, html, text })  a reusable template
 *   sendTemplatedEmail(template, params, { to })  render + send
 *
 * Sent through SES from `EMAIL_FROM`. Feature code imports from
 * "@/server/platform/email", never from the AWS SDK.
 */
export { InvalidEmailAddressError, sendEmail, sendTemplatedEmail } from './ses';
export type { SendEmailInput } from './ses';
export { defineEmailTemplate, escapeHtml, renderEmail } from './template';
export type { EmailTemplate, RenderedEmail } from './template';
