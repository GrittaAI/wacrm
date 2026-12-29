"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { CheckCheck, Check, AlertCircle, Clock, MessageCircle, UserCheck, UserPlus, Phone } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button, buttonVariants } from "@/components/ui/button";
import { createDataClient } from "@/lib/data/client";
import type { EnquiryCardData } from "@/lib/coaching/enquiry-board";
import { chatLines, unansweredCount, type ChatLine, type ChatMessage } from "@/lib/coaching/enquiry-chat";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CardActivity } from "@/components/boards/card-activity";
import { useAuth } from "@/hooks/use-auth";
import { useOpenChat } from "@/hooks/use-open-chat";
import { WaitBadge } from "./wait-badge";
import { LeadSourceField } from "@/components/lead-source/lead-source";
import type { LeadSource, LeadSourceDetail } from "@/lib/lead-source/sources";

const RECENT = 20;

interface EnquiryDetailSheetProps {
  card: EnquiryCardData | null;
  stageName: string;
  stageColor: string;
  canAct: boolean;
  onOpenChange: (open: boolean) => void;
  onMakeClient: (card: EnquiryCardData) => void;
  /** The card's lead source was changed here; the board shows it at once. */
  onLeadSourceSaved?: (dealId: string, next: { lead_source: LeadSource; lead_source_detail: LeadSourceDetail }) => void;
  /**
   * The board is filtered to this source and the card no longer has it
   * (its source was just changed here): the sheet stays open and says
   * so; the card leaves the board when the sheet closes.
   */
  outsideFilter?: LeadSource | null;
}

/** What opens when a coach taps an enquiry: who it is, the latest chat, and the way into the Inbox. */
export function EnquiryDetailSheet({
  card: current,
  stageName,
  stageColor,
  canAct,
  onOpenChange,
  onMakeClient,
  onLeadSourceSaved,
  outsideFilter,
}: EnquiryDetailSheetProps) {
  const t = useTranslations("Coaching.enquiries.detail");
  const tSource = useTranslations("LeadSource");
  const tActivity = useTranslations("Boards.activity");
  const tOpen = useTranslations("LeadSheets.openChat");
  const { defaultCurrency, leadsOnly } = useAuth();
  const { openChat, opening } = useOpenChat();
  const [tab, setTab] = useState<"chat" | "activity">("chat");
  // Bumped after a lead source edit, so the Activity tab reloads and shows it.
  const [activityVersion, setActivityVersion] = useState(0);
  // Keeps showing the last card while the sheet slides shut.
  const [last, setLast] = useState(current);
  if (current && current !== last) {
    setLast(current);
    if (current.dealId !== last?.dealId) setTab("chat");
  }
  const card = current ?? last;
  const conversationId = card?.conversationId ?? null;
  // Keyed by chat, so opening another card never shows the last one's messages.
  const [loaded, setLoaded] = useState<{ id: string; lines: ChatLine[] | null } | null>(null);
  const lines = loaded && loaded.id === conversationId ? loaded.lines : null;
  const failed = !!loaded && loaded.id === conversationId && loaded.lines === null;
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await createDataClient()
        .from("messages")
        .select("id, sender_type, content_type, content_text, status, created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(RECENT);
      if (cancelled) return;
      setLoaded({ id: conversationId, lines: error ? null : chatLines((data ?? []) as ChatMessage[]) });
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  useEffect(() => {
    if (lines?.length) bottom.current?.scrollIntoView({ block: "end" });
  }, [lines]);

  const waiting = lines ? unansweredCount(lines) : 0;

  return (
    <Sheet open={!!current} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md" data-testid="enquiry-detail">
        {card && (
          <>
            <SheetHeader className="border-b border-border pr-12">
              <SheetTitle className="flex items-center gap-2">
                <span className="truncate">{card.name}</span>
              </SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                  <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: stageColor }} />
                  {stageName}
                </span>
                {card.phone && (
                  <span className="inline-flex items-center gap-1 text-xs">
                    <Phone className="size-3" aria-hidden />
                    {card.phone}
                  </span>
                )}
                <WaitBadge level={card.wait.level} minutes={card.wait.minutes} />
              </SheetDescription>
              <LeadSourceField
                className="pt-1"
                source={card.leadSource}
                detail={card.leadSourceDetail}
                canEdit={canAct}
                excludeContactId={card.contactId}
                save={async (next) => {
                  const { data, error } = await createDataClient()
                    .from("deals")
                    .update(next)
                    .eq("id", card.dealId)
                    .select("id");
                  if (error || !Array.isArray(data) || data.length === 0) return false;
                  onLeadSourceSaved?.(card.dealId, next);
                  setActivityVersion((v) => v + 1);
                  return true;
                }}
              />
              {outsideFilter && (
                <p className="text-xs text-muted-foreground" role="status" data-testid="enquiry-outside-filter">
                  {tSource("filter.noLongerMatches", { source: tSource(`sources.${outsideFilter}`) })}
                </p>
              )}
            </SheetHeader>

            <Tabs value={tab} onValueChange={(v) => setTab(v as "chat" | "activity")} className="min-h-0 flex-1 gap-0">
              <div className="border-b border-border px-4">
                <TabsList variant="line" aria-label={tActivity("tabsLabel")} className="h-10 max-md:h-12">
                  <TabsTrigger value="chat" className="cursor-pointer px-3 max-md:min-h-11" data-testid="enquiry-tab-chat">
                    {tActivity("chatTab")}
                  </TabsTrigger>
                  <TabsTrigger value="activity" className="cursor-pointer px-3 max-md:min-h-11" data-testid="enquiry-tab-activity">
                    {tActivity("tab")}
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="chat" className="flex min-h-0 flex-1 flex-col">
                {conversationId && lines && lines.length > 0 && (
                  <div
                    role="status"
                    className={cn(
                      "mx-4 mt-4 flex items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                      waiting > 0
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-800 night:text-amber-200"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 night:text-emerald-200",
                    )}
                  >
                    {waiting > 0 ? <Clock className="size-4 shrink-0" aria-hidden /> : <CheckCheck className="size-4 shrink-0" aria-hidden />}
                    {waiting > 0 ? t("waitingBanner", { count: waiting }) : t("repliedBanner")}
                  </div>
                )}

                <p className="px-4 pt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("recent")}</p>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-2">
                  {!conversationId ? (
                    <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{t("noChat")}</p>
                  ) : failed ? (
                    <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{t("loadFailed")}</p>
                  ) : !lines ? (
                    <ChatSkeleton />
                  ) : lines.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{t("empty")}</p>
                  ) : (
                    <ol className="space-y-2" aria-label={t("recent")}>
                      {lines.map((line) => (
                        <Bubble key={line.id} line={line} />
                      ))}
                    </ol>
                  )}
                  <div ref={bottom} />
                </div>
              </TabsContent>
              <TabsContent value="activity" className="flex min-h-0 flex-1 flex-col">
                <CardActivity key={activityVersion} dealId={card.dealId} currency={defaultCurrency} />
              </TabsContent>
            </Tabs>

            <SheetFooter className="flex-col gap-2 border-t border-border sm:flex-col">
              {!conversationId && canAct && card.contactId && (
                <Button size="lg" className="w-full" disabled={opening} onClick={() => void openChat(card.dealId)} data-testid="enquiry-open-chat">
                  <MessageCircle className="size-4" />
                  {tOpen("button")}
                </Button>
              )}
              {conversationId && (
                <Link
                  data-testid="enquiry-open-chat"
                  href={`/inbox?c=${conversationId}`}
                  className={cn(buttonVariants({ size: "lg" }), "w-full bg-primary text-primary-foreground hover:bg-primary/90")}
                >
                  <MessageCircle className="size-4" />
                  {leadsOnly ? tOpen("button") : t("openInbox")}
                </Link>
              )}
              {card.clientId ? (
                <Link href={`/clients/${card.clientId}`} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}>
                  <UserCheck className="size-4" />
                  {t("viewClient")}
                </Link>
              ) : (
                canAct &&
                card.contactId && (
                  <Button variant="outline" size="lg" className="w-full" onClick={() => onMakeClient(card)}>
                    <UserPlus className="size-4" />
                    {t("makeClient")}
                  </Button>
                )
              )}
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

const MEDIA = ["image", "document", "audio", "video", "location", "template"] as const;

function Bubble({ line }: { line: ChatLine }) {
  const t = useTranslations("Coaching.enquiries.detail");
  const format = useFormatter();
  const media = (MEDIA as readonly string[]).includes(line.content_type) ? line.content_type : null;
  const text = line.content_text?.trim();
  const when = useMemo(() => new Date(line.created_at), [line.created_at]);
  const mine = line.side === "you";
  return (
    <li className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
      <div
        className={cn(
          "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm",
          mine ? "rounded-br-md bg-primary/15 text-foreground" : "rounded-bl-md bg-muted text-foreground",
          line.unanswered && "ring-1 ring-amber-500/50",
        )}
      >
        {media && <span className="mb-0.5 block text-xs font-medium text-muted-foreground">{t(`media.${media}`)}</span>}
        {text || (!media && <span className="italic text-muted-foreground">{t("noText")}</span>)}
      </div>
      <div className="mt-0.5 flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground">
        <time dateTime={line.created_at}>{format.dateTime(when, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</time>
        {mine && <SentStatus status={line.status} />}
        {mine && line.sender_type === "bot" && <span>· {t("bot")}</span>}
        {line.unanswered && <span className="font-semibold text-amber-700 night:text-amber-300">· {t("notAnswered")}</span>}
      </div>
    </li>
  );
}

function SentStatus({ status }: { status: string }) {
  const t = useTranslations("Coaching.enquiries.detail.status");
  if (status === "failed")
    return (
      <span className="inline-flex items-center gap-0.5 text-red-600 night:text-red-400">
        <AlertCircle className="size-3" aria-hidden />
        {t("failed")}
      </span>
    );
  if (status === "read") return <CheckCheck className="size-3.5 text-sky-500" aria-label={t("read")} />;
  if (status === "delivered") return <CheckCheck className="size-3.5" aria-label={t("delivered")} />;
  if (status === "sending") return <Clock className="size-3" aria-label={t("sending")} />;
  return <Check className="size-3.5" aria-label={t("sent")} />;
}

function ChatSkeleton() {
  return (
    <div className="space-y-2" aria-hidden>
      {[60, 75, 45, 70].map((w, i) => (
        <div key={i} className={cn("flex", i % 2 ? "justify-end" : "justify-start")}>
          <div className="h-9 animate-pulse rounded-2xl bg-muted" style={{ width: `${w}%` }} />
        </div>
      ))}
    </div>
  );
}
