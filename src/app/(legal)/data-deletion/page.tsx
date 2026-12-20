import type { Metadata } from 'next';
import Link from 'next/link';
import { LEGAL_CONTACT_EMAIL, LEGAL_UPDATED } from '../contact';

export const metadata: Metadata = { title: 'Data Deletion' };

export default function DataDeletionPage() {
  return (
    <>
      <h1>Data Deletion Instructions</h1>
      <p className="text-muted-foreground">Last updated: {LEGAL_UPDATED}</p>

      <h2>If you use the Gritta AI CRM</h2>
      <ul>
        <li>
          Delete individual contacts, conversations or records from inside the
          app.
        </li>
        <li>
          To disconnect WhatsApp or Instagram, remove the connection in
          Settings, or remove the app from your Meta Business settings.
        </li>
        <li>
          To delete your whole account and all its data, email us from the
          account&apos;s email address.
        </li>
      </ul>

      <h2>If you messaged a business that uses Gritta AI</h2>
      <p>
        Email us with the phone number or Instagram username you used and the
        business you contacted. We will delete your data or pass the request to
        that business, which controls it.
      </p>

      <h2>How to reach us</h2>
      <p>
        Email{' '}
        <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a> with
        the subject &quot;Data deletion request&quot;. We confirm within 7 days
        and complete deletion within 30 days.
      </p>

      <p>
        See also our <Link href="/privacy">Privacy Policy</Link>.
      </p>
    </>
  );
}
