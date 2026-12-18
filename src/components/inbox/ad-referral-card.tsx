"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Megaphone } from "lucide-react";
import { format } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { createDataClient } from "@/lib/data/client";
import { getDateLocale } from "@/i18n/date-locale";

interface AdReferralRow {
  source_type: string | null;
  source_id: string | null;
  source_url: string | null;
  headline: string | null;
  body: string | null;
  created_at: string;
}

/**
 * "Came from an ad" card for the inbox contact panel: the latest
 * Click-to-WhatsApp ad this contact messaged from (migration 063).
 * Renders nothing for contacts who never came from an ad.
 */
export function AdReferralCard({ contactId }: { contactId: string }) {
  const t = useTranslations("Inbox.sidebar");
  const dateLocale = getDateLocale(useLocale());
  const [ad, setAd] = useState<AdReferralRow | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await createDataClient()
        .from("ad_referrals")
        .select("source_type, source_id, source_url, headline, body, created_at")
        .eq("contact_id", contactId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!cancelled) setAd((data as AdReferralRow | null) ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  if (!ad) return null;

  // Only link to http(s) URLs Meta gave us.
  const href = ad.source_url && /^https?:\/\//i.test(ad.source_url) ? ad.source_url : null;

  return (
    <div className="mt-4 rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <Megaphone className="h-3 w-3" />
        {ad.source_type === "post" ? t("fromPost") : t("fromAd")}
      </div>
      {ad.headline && <p className="mt-2 text-sm font-medium text-foreground">{ad.headline}</p>}
      {ad.body && <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{ad.body}</p>}
      <p className="mt-2 text-[11px] text-muted-foreground">
        {format(new Date(ad.created_at), "PP", { locale: dateLocale })}
        {ad.source_id ? ` · ${t("adId", { id: ad.source_id })}` : ""}
      </p>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          {t("viewAd")}
          <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}
