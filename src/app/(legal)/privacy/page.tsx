import type { Metadata } from 'next';
import Link from 'next/link';
import { LEGAL_CONTACT_EMAIL, LEGAL_UPDATED } from '../contact';
import { isWahaEnabled } from '@/lib/whatsapp/waha-enabled';

export const metadata: Metadata = { title: 'Privacy Policy' };

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <p className="text-muted-foreground">Last updated: {LEGAL_UPDATED}</p>

      <p>
        This policy explains how Gritta AI (&quot;we&quot;, &quot;us&quot;)
        collects, uses and protects information in the Gritta AI CRM at
        crm.grittaai.com (the &quot;Service&quot;). The Service lets businesses
        (our &quot;customers&quot;) manage conversations with their own
        customers over WhatsApp and Instagram, using Meta&apos;s official APIs.
      </p>
      {isWahaEnabled() && (
        <p>
          On this site, a customer can instead link a WhatsApp number through
          WhatsApp Web, using a self-hosted connector (WAHA) rather than
          Meta&apos;s APIs. That connection is not provided or endorsed by
          WhatsApp, and WhatsApp may restrict or ban numbers that use it. The
          same data is collected and handled as described below.
        </p>
      )}

      <h2>Information we collect</h2>
      <ul>
        <li>
          <strong>Account information:</strong> name, email address and sign-in
          details of the people who use the Service.
        </li>
        <li>
          <strong>Business assets you connect:</strong> WhatsApp Business
          Account and phone number IDs, Instagram professional account and
          Facebook Page IDs, and the access tokens Meta issues for them. Tokens
          are encrypted at rest.
        </li>
        <li>
          <strong>Conversation data:</strong> messages, media, comments and
          profile details (such as name, username, phone number and profile
          picture) of people who message or interact with a connected WhatsApp
          number or Instagram account.
        </li>
        <li>
          <strong>CRM data you add:</strong> contacts, notes, tags, deals,
          templates, automations and similar records.
        </li>
        <li>
          <strong>Technical data:</strong> logs, IP addresses and browser
          details needed to run and secure the Service.
        </li>
      </ul>

      <h2>How we use information</h2>
      <ul>
        <li>
          To provide the Service: show, send and receive messages, run the
          automations and flows our customers set up, and keep CRM records.
        </li>
        <li>To secure the Service, prevent abuse and troubleshoot problems.</li>
        <li>To contact account holders about the Service.</li>
      </ul>
      <p>
        We do not sell personal information, and we do not use data received
        from Meta&apos;s platforms for advertising or to build profiles beyond
        what a customer needs to serve their own contacts.
      </p>

      <h2>Data from Meta platforms</h2>
      <p>
        When a customer connects WhatsApp or Instagram, we receive data through
        Meta&apos;s APIs only for the permissions the customer grants. We use it
        solely to provide the Service to that customer, in line with Meta&apos;s
        Platform Terms and Developer Policies. A customer can disconnect at any
        time from the Service&apos;s settings or from their Meta business
        settings, which stops further data access.
      </p>

      <h2>Who we share information with</h2>
      <ul>
        <li>
          <strong>Meta</strong>, to send and receive WhatsApp and Instagram
          messages.
        </li>
        <li>
          <strong>Amazon Web Services</strong>, which hosts the Service and its
          database.
        </li>
        <li>
          <strong>AI providers</strong> (such as OpenAI or Anthropic), only if a
          customer turns on AI features with their own API key.
        </li>
        <li>Authorities, where the law requires it.</li>
      </ul>

      <h2>Retention</h2>
      <p>
        We keep data while the customer&apos;s account is active. When a
        customer deletes data or closes their account, we delete it from our
        active systems within 30 days, and from backups when they expire.
      </p>

      <h2>Your choices and rights</h2>
      <p>
        You can ask to access, correct or delete your personal information. If
        you messaged a business that uses the Service, that business controls
        your data, and you can also contact them directly. See{' '}
        <Link href="/data-deletion">how to request data deletion</Link>.
      </p>

      <h2>Security</h2>
      <p>
        Data is encrypted in transit and at rest, access tokens are encrypted
        with a separate key, and access is limited to the account&apos;s own
        users.
      </p>

      <h2>Changes</h2>
      <p>
        We will post any changes to this policy on this page and update the date
        above.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or requests:{' '}
        <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>
      </p>
    </>
  );
}
