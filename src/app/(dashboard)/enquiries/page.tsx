import { redirect } from "next/navigation";
import { boardsRedirectPath } from "@/lib/pipelines/boards";

// Enquiries became the Opportunity board on /boards. next.config.ts
// redirects /enquiries before this page is reached; this page is the
// fallback for anything that still renders it (an old cached link).
export default async function EnquiriesRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(boardsRedirectPath(await searchParams));
}
