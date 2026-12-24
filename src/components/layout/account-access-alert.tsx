"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, TriangleAlert } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert";

/**
 * Tells the user when their account context didn't resolve.
 *
 * Without it the app looks completely normal and simply refuses to
 * save anything: RLS denies every write whose `is_account_member`
 * check has no account to test, and `useCan` returns false for every
 * capability when the role is null, so buttons sit disabled with no
 * explanation. Issue #471 was reported as "nothing saves, nothing
 * changes, all blocked" — which was accurate, and invisible.
 *
 * Renders nothing on the happy path.
 */
export function AccountAccessAlert() {
  const { accountStatus, accountStatusDetail, refreshProfile } = useAuth();
  const t = useTranslations("AccountAccess");
  const [retrying, setRetrying] = useState(false);

  if (accountStatus === "loading" || accountStatus === "ready") return null;

  const retry = async () => {
    setRetrying(true);
    try {
      await refreshProfile();
    } finally {
      setRetrying(false);
    }
  };

  const body = accountStatus === "unlinked" ? t("unlinkedBody") : t("errorBody");
  // Above the inbox on a phone (fill-banner:, globals.css) it is one
  // compact strip: icon, title, the start of the text (cut with "…", the
  // whole of it in the tooltip and on every other screen) and Retry.
  return (
    <Alert
      variant="destructive"
      title={body}
      className="mb-4 fill-banner:mb-0 fill-banner:flex fill-banner:items-center fill-banner:gap-2 fill-banner:rounded-none fill-banner:border-x-0 fill-banner:border-t-0 fill-banner:py-1! fill-banner:pr-1! fill-banner:pl-3!"
    >
      <TriangleAlert className="fill-banner:shrink-0" />
      <AlertTitle className="fill-banner:min-w-0 fill-banner:shrink fill-banner:truncate">
        {accountStatus === "unlinked" ? t("unlinkedTitle") : t("errorTitle")}
      </AlertTitle>
      <AlertDescription className="fill-banner:min-w-0 fill-banner:flex-1 fill-banner:truncate">
        {body}
        {accountStatusDetail ? (
          // The raw reason, so a self-hoster reading a bug report has
          // something to act on instead of just "it's broken".
          <span className="mt-1 block font-mono text-xs opacity-70 fill-banner:mt-0 fill-banner:ml-1 fill-banner:inline">
            {accountStatusDetail}
          </span>
        ) : null}
      </AlertDescription>
      <AlertAction className="fill-banner:static fill-banner:shrink-0">
        <Button size="sm" variant="outline" onClick={retry} disabled={retrying}>
          {retrying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {t("retry")}
        </Button>
      </AlertAction>
    </Alert>
  );
}
