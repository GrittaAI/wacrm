import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// Public legal pages (privacy policy, data deletion). They sit outside
// (auth) and (dashboard) so the middleware never redirects them: Meta's
// app review fetches these URLs anonymously, and they must be indexable.
export const metadata: Metadata = {
  robots: { index: true, follow: true },
};

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <main className="bg-background text-foreground min-h-screen px-4 py-12">
      <article className="mx-auto max-w-3xl space-y-6 text-sm leading-7 [&_a]:underline [&_h1]:text-3xl [&_h1]:font-semibold [&_h2]:pt-4 [&_h2]:text-xl [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6">
        {children}
      </article>
    </main>
  );
}
