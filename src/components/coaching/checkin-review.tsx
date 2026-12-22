"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowDownRight, ArrowUpRight, MessageCircle, Send, UserRound } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { storageObjectPath } from "@/lib/storage/object-url";
import { useCoachingSettings } from "@/hooks/use-coaching-settings";
import { announceCheckinsChanged } from "@/hooks/use-checkins-to-review";
import { formatWhen } from "@/components/coaching/format";
import type { CheckinDisplay } from "@/lib/coaching/schedule";
import {
  PHOTO_SLOTS,
  type CheckinAnswers,
  type CheckinAnswerValue,
  type CheckinPhoto,
  type CheckinQuestion,
} from "@/lib/coaching/types";
import { cn } from "@/lib/utils";

export interface ReviewSubmission {
  id: string;
  clientId: string;
  clientName: string;
  conversationId: string | null;
  week: number;
  lengthWeeks: number;
  state: CheckinDisplay;
  dueAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  questions: CheckinQuestion[];
  answers: CheckinAnswers;
  photos: CheckinPhoto[];
  clientNote: string | null;
  feedback: string | null;
}

function useAnswerText() {
  const t = useTranslations("Coaching.checkins");
  const locale = useLocale();
  return (q: CheckinQuestion, v: CheckinAnswerValue | undefined) => {
    if (v === undefined || v === null || v === "") return null;
    if (q.type === "yesno") return v === true || v === "yes" ? t("yes") : t("no");
    if (q.type === "number") {
      const n = typeof v === "number" ? v.toLocaleString(locale) : String(v);
      return q.unit ? `${n} ${q.unit}` : n;
    }
    if (q.type === "scale") return `${v}/10`;
    return String(v);
  };
}

export function CheckinReview({
  submission,
  previous,
  canAct,
  onReviewed,
}: {
  submission: ReviewSubmission;
  previous: CheckinAnswers | null;
  canAct: boolean;
  onReviewed: () => void;
}) {
  const t = useTranslations("Coaching.checkins");
  const locale = useLocale();
  const answerText = useAnswerText();
  const [feedback, setFeedback] = useState(submission.feedback ?? "");
  const [saving, setSaving] = useState<"send" | "only" | null>(null);

  useEffect(() => {
    // A different check-in was opened: start its feedback fresh.
     
    setFeedback(submission.feedback ?? "");
  }, [submission.id, submission.feedback]);

  const { settings } = useCoachingSettings();
  const when = (iso: string) => formatWhen(new Date(iso), locale, settings.timezone);
  const photoBySlot = new Map(submission.photos.map((p) => [p.slot, p]));

  async function review(send: boolean) {
    setSaving(send ? "send" : "only");
    try {
      const res = await fetch(`/api/coaching/checkins/${submission.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feedback: feedback.trim() || null, send }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(t("reviewFailed"));
        return;
      }
      if (body.sent === "sent") toast.success(t("reviewedSent"));
      else if (body.sent === "failed") toast.warning(t("sendFailed"));
      else toast.success(t("reviewedOnly"));
      announceCheckinsChanged();
      onReviewed();
    } catch {
      toast.error(t("reviewFailed"));
    } finally {
      setSaving(null);
    }
  }

  const submitted = submission.state === "submitted" || submission.state === "reviewed";

  return (
    <article className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-foreground">{submission.clientName}</h2>
          <p className="text-sm text-muted-foreground">
            {t("week", { week: submission.week })} ·{" "}
            {submission.submittedAt
              ? t("submittedAt", { when: when(submission.submittedAt) })
              : t("dueAt", { when: when(submission.dueAt) })}
          </p>
        </div>
        <div className="flex gap-2">
          {submission.conversationId && (
            <Link href={`/inbox?c=${submission.conversationId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <MessageCircle className="size-4" />
              {t("openChat")}
            </Link>
          )}
          <Link href={`/clients/${submission.clientId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <UserRound className="size-4" />
            {t("openClient")}
          </Link>
        </div>
      </header>

      {!submitted ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {t("notSubmitted", { name: submission.clientName })}
        </p>
      ) : (
        <>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {submission.questions.map((q) => {
              const value = answerText(q, submission.answers[q.id]);
              const before = previous ? answerText(q, previous[q.id]) : null;
              const now = Number(submission.answers[q.id]);
              const was = previous ? Number(previous[q.id]) : NaN;
              const diff = q.type === "number" && Number.isFinite(now) && Number.isFinite(was) ? Math.round((now - was) * 10) / 10 : null;
              return (
                <div key={q.id} className={cn("min-w-0", q.type === "text" && "sm:col-span-2")}>
                  <dt className="text-xs font-medium text-muted-foreground">{q.label}</dt>
                  <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-sm text-foreground">
                    <span className={cn("whitespace-pre-wrap break-words", !value && "text-muted-foreground")}>
                      {value ?? t("noAnswer")}
                    </span>
                    {diff !== null && diff !== 0 && (
                      <span className={cn("inline-flex items-center text-xs", diff < 0 ? "text-emerald-600 night:text-emerald-400" : "text-amber-600 night:text-amber-400")}>
                        {diff < 0 ? <ArrowDownRight className="size-3" aria-hidden /> : <ArrowUpRight className="size-3" aria-hidden />}
                        {Math.abs(diff).toLocaleString(locale)}
                      </span>
                    )}
                    {before && q.type !== "text" && (
                      <span className="text-xs text-muted-foreground">{t("lastWeek", { value: before })}</span>
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>

          <section aria-labelledby={`photos-${submission.id}`}>
            <h3 id={`photos-${submission.id}`} className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("photos")}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {PHOTO_SLOTS.map((slot) => {
                const photo = photoBySlot.get(slot);
                const slotLabel = t(`slots.${slot}`);
                return (
                  <figure key={slot} className="space-y-1">
                    {photo ? (
                      <a href={storageObjectPath(photo.key)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-border bg-muted">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={storageObjectPath(photo.key)}
                          alt={t("photoAlt", { name: submission.clientName, slot: slotLabel, week: submission.week })}
                          loading="lazy"
                          className="aspect-[3/4] w-full object-cover transition-transform hover:scale-[1.02]"
                        />
                      </a>
                    ) : (
                      <div className="flex aspect-[3/4] items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
                        {t("noPhoto")}
                      </div>
                    )}
                    <figcaption className="text-center text-xs text-muted-foreground">{slotLabel}</figcaption>
                  </figure>
                );
              })}
            </div>
          </section>

          {submission.clientNote && (
            <blockquote className="rounded-lg border-l-4 border-primary/60 bg-muted/40 px-4 py-3 text-sm text-foreground">
              <p className="mb-1 text-xs font-medium text-muted-foreground">{t("clientNote", { name: submission.clientName })}</p>
              <p className="whitespace-pre-wrap break-words">{submission.clientNote}</p>
            </blockquote>
          )}

          {submission.state === "reviewed" ? (
            <section className="rounded-lg border border-border bg-muted/30 p-4">
              <p className="text-xs font-medium text-muted-foreground">
                {t("yourFeedback")}
                {submission.reviewedAt && ` · ${t("reviewedAt", { when: when(submission.reviewedAt) })}`}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">{submission.feedback || "—"}</p>
            </section>
          ) : (
            canAct && (
              <section className="space-y-3">
                <label htmlFor={`fb-${submission.id}`} className="text-sm font-medium text-foreground">
                  {t("feedback")}
                </label>
                <Textarea
                  id={`fb-${submission.id}`}
                  rows={5}
                  maxLength={4000}
                  value={feedback}
                  placeholder={t("feedbackPlaceholder")}
                  onChange={(e) => setFeedback(e.target.value)}
                />
                <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                  <Button variant="outline" disabled={saving !== null} onClick={() => review(false)}>
                    {t("reviewOnly")}
                  </Button>
                  <Button disabled={saving !== null || !feedback.trim()} onClick={() => review(true)}>
                    <Send className="size-4" />
                    {t("sendAndReview")}
                  </Button>
                </div>
              </section>
            )
          )}
        </>
      )}
    </article>
  );
}
