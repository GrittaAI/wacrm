"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowLeft, Camera, CheckCircle2, Link2Off, Loader2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PHOTO_SLOTS, type CheckinAnswerValue, type CheckinPhoto, type CheckinQuestion, type PhotoSlot } from "@/lib/coaching/types";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

interface View {
  weekNumber: number;
  lengthWeeks: number;
  status: "open" | "submitted" | "reviewed";
  questions: CheckinQuestion[];
  answers: Record<string, CheckinAnswerValue>;
  photos: CheckinPhoto[];
  clientNote: string | null;
  clientFirstName: string | null;
  coachName: string | null;
}

type Phase = "loading" | "gone" | "error" | "intro" | "question" | "photos" | "note" | "done";
type Draft = Record<string, string | number | boolean>;

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

function isEmpty(v: Draft[string] | undefined) {
  return v === undefined || v === "";
}

function numberOk(v: Draft[string] | undefined) {
  if (isEmpty(v)) return true;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 1000;
}

export default function PublicCheckinPage() {
  const { token } = useParams<{ token: string }>();
  const t = useTranslations("Coaching.public");
  const [phase, setPhase] = useState<Phase>("loading");
  const [view, setView] = useState<View | null>(null);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<Draft>({});
  const [photos, setPhotos] = useState<CheckinPhoto[]>([]);
  const [previews, setPreviews] = useState<Partial<Record<PhotoSlot, string>>>({});
  const [uploading, setUploading] = useState<PhotoSlot | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<View["status"]>("open");
  const fileInputs = useRef<Partial<Record<PhotoSlot, HTMLInputElement | null>>>({});

  const api = `/api/checkin/${encodeURIComponent(token)}`;

  const load = useCallback(async () => {
    setPhase("loading");
    try {
      const res = await fetch(api, { cache: "no-store" });
      if (res.status === 404) {
        setPhase("gone");
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const v = (await res.json()) as View;
      setView(v);
      setDraft({ ...v.answers });
      setPhotos(v.photos);
      setNote(v.clientNote ?? "");
      setStatus(v.status);
      setPhase(v.status === "open" ? "intro" : "done");
    } catch {
      setPhase("error");
    }
  }, [api]);

  useEffect(() => {
    // Fetches, then sets state when the data arrives.
    void load();
  }, [load]);

  const save = useCallback(
    async (submit: boolean, nextPhotos = photos) => {
      const res = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: draft, photos: nextPhotos, note, submit }),
      });
      if (res.status === 404) {
        setPhase("gone");
        return null;
      }
      if (res.status === 400) {
        const body = (await res.json().catch(() => ({}))) as { errors?: Record<string, string> };
        return { ok: false as const, errors: body.errors ?? {} };
      }
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { status: View["status"] };
      return { ok: true as const, status: body.status };
    },
    [api, draft, note, photos],
  );

  if (phase === "loading") {
    return (
      <Shell>
        <div className="space-y-4 py-8" role="status" aria-busy="true">
          <span className="sr-only">{t("loading")}</span>
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-11 w-full rounded-lg" />
        </div>
      </Shell>
    );
  }

  if (phase === "gone" || phase === "error") {
    return (
      <Shell>
        <div className="flex flex-col items-center gap-3 py-20 text-center">
          <Link2Off className="size-8 text-muted-foreground" aria-hidden />
          <h1 className="text-xl font-semibold text-foreground">{phase === "gone" ? t("goneTitle") : t("title")}</h1>
          <p className="max-w-xs text-sm text-muted-foreground">{phase === "gone" ? t("goneBody") : t("loadFailed")}</p>
          {phase === "error" && (
            <Button variant="outline" onClick={() => void load()}>
              <RefreshCw className="size-4" />
              {t("tryAgain")}
            </Button>
          )}
        </div>
      </Shell>
    );
  }

  if (!view) return null;
  const questions = view.questions;
  const total = questions.length;
  const name = view.clientFirstName;

  if (phase === "done") {
    return (
      <Shell>
        <div className="flex flex-col items-center gap-3 py-20 text-center">
          <CheckCircle2 className="size-10 text-emerald-500" aria-hidden />
          <h1 className="text-2xl font-semibold text-foreground">{name ? t("doneTitle", { name }) : t("doneTitleNoName")}</h1>
          <p className="max-w-xs text-sm text-muted-foreground">{status === "reviewed" ? t("reviewedBody") : t("doneBody", { week: view.weekNumber })}</p>
          <Button
            variant="outline"
            className="mt-2"
            onClick={() => {
              setIndex(0);
              setPhase("question");
            }}
          >
            {t("editAnswers")}
          </Button>
        </div>
      </Shell>
    );
  }

  if (phase === "intro") {
    return (
      <Shell>
        <div className="space-y-4 py-10">
          {view.coachName && <p className="text-sm font-medium text-primary">{t("fromCoach", { coach: view.coachName })}</p>}
          <h1 className="text-2xl font-semibold leading-tight text-foreground">
            {name ? t("greeting", { name, week: view.weekNumber }) : t("greetingNoName", { week: view.weekNumber })}
          </h1>
          <p className="text-sm text-muted-foreground">{t("intro")}</p>
          <Button size="lg" className="w-full" onClick={() => setPhase(total > 0 ? "question" : "photos")}>
            {t("start")}
          </Button>
        </div>
      </Shell>
    );
  }

  // Steps after the intro: each question, then photos, then the note.
  const stepCount = total + 2;
  const stepNumber = phase === "question" ? index + 1 : phase === "photos" ? total + 1 : total + 2;

  async function advance() {
    setError(null);
    if (phase === "question") {
      const q = questions[index];
      const v = draft[q.id];
      if (q.type === "number" && !numberOk(v)) return setError(t("invalidNumber"));
      if (q.required && isEmpty(v)) return setError(t("required"));
      // Save quietly as they go; a failed draft save doesn't block them.
      void save(false).catch(() => undefined);
      if (index + 1 < total) setIndex(index + 1);
      else setPhase("photos");
      return;
    }
    if (phase === "photos") {
      setPhase("note");
      return;
    }
    setBusy(true);
    try {
      const result = await save(true);
      if (!result) return;
      if (!result.ok) {
        const first = questions.findIndex((q) => result.errors[q.id]);
        setError(t("fixAnswers"));
        if (first >= 0) {
          setIndex(first);
          setPhase("question");
        }
        return;
      }
      setStatus(result.status);
      setPhase("done");
    } catch {
      setError(t("saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  function goBack() {
    setError(null);
    if (phase === "note") return setPhase("photos");
    if (phase === "photos") {
      if (total === 0) return setPhase("intro");
      setIndex(total - 1);
      return setPhase("question");
    }
    if (index === 0) return setPhase("intro");
    setIndex(index - 1);
  }

  async function upload(slot: PhotoSlot, file: File) {
    setError(null);
    if (!file.type.startsWith("image/")) return setError(t("notImage"));
    if (file.size > MAX_PHOTO_BYTES) return setError(t("tooBig"));
    setUploading(slot);
    try {
      const res = await fetch(`${api}/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentType: file.type, size: file.size }),
      });
      if (res.status === 404) return setPhase("gone");
      if (!res.ok) throw new Error(String(res.status));
      const target = (await res.json()) as { key: string; url: string; method?: string; headers?: Record<string, string> };
      const put = await fetch(target.url, { method: target.method ?? "PUT", headers: target.headers, body: file });
      if (!put.ok) throw new Error(String(put.status));
      const next = [...photos.filter((p) => p.slot !== slot), { slot, key: target.key }];
      setPhotos(next);
      setPreviews((p) => ({ ...p, [slot]: URL.createObjectURL(file) }));
      void save(false, next).catch(() => undefined);
    } catch {
      setError(t("uploadFailed"));
    } finally {
      setUploading(null);
    }
  }

  function removePhoto(slot: PhotoSlot) {
    const next = photos.filter((p) => p.slot !== slot);
    setPhotos(next);
    setPreviews((p) => ({ ...p, [slot]: undefined }));
    void save(false, next).catch(() => undefined);
  }

  const q = phase === "question" ? questions[index] : null;
  const setValue = (v: Draft[string]) => {
    setError(null);
    if (q) setDraft((d) => ({ ...d, [q.id]: v }));
  };
  const isLast = phase === "note";

  return (
    <Shell>
      <div className="flex min-h-[calc(100dvh-2rem)] flex-col py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={goBack}
            aria-label={t("back")}
            className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ArrowLeft className="size-5" />
          </button>
          <div className="flex-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(stepNumber / stepCount) * 100}%` }} />
            </div>
          </div>
        </div>

        <div className="mt-8 flex-1 space-y-5">
          {q && (
            <>
              <p className="text-xs font-medium text-muted-foreground">{t("progress", { current: index + 1, total })}</p>
              <label htmlFor={`q-${q.id}`} className="block text-xl font-semibold leading-snug text-foreground">
                {q.label}
                {!q.required && <span className="ml-2 align-middle text-xs font-normal text-muted-foreground">{t("optional")}</span>}
              </label>
              <QuestionInput question={q} value={draft[q.id]} onChange={setValue} onEnter={() => void advance()} t={t} />
            </>
          )}

          {phase === "photos" && (
            <>
              <h2 className="text-xl font-semibold text-foreground">{t("photosTitle")}</h2>
              <p className="text-sm text-muted-foreground">{t("photosHint")}</p>
              <div className="grid grid-cols-3 gap-3">
                {PHOTO_SLOTS.map((slot) => {
                  const has = photos.some((p) => p.slot === slot);
                  const src = previews[slot] ?? (has ? `${api}/photo?slot=${slot}` : null);
                  const label = t(`slots.${slot}`);
                  return (
                    <div key={slot} className="space-y-1.5">
                      <div className="relative aspect-[3/4] overflow-hidden rounded-xl border border-border bg-muted">
                        {src ? (
                          <>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={src} alt={label} className="size-full object-cover" />
                            <button
                              type="button"
                              aria-label={t("removePhoto", { slot: label })}
                              onClick={() => removePhoto(slot)}
                              className="absolute right-1.5 top-1.5 inline-flex size-7 items-center justify-center rounded-full bg-black/60 text-white"
                            >
                              <X className="size-4" />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            aria-label={t("addPhoto", { slot: label })}
                            disabled={uploading !== null}
                            onClick={() => fileInputs.current[slot]?.click()}
                            className="flex size-full flex-col items-center justify-center gap-1.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                          >
                            {uploading === slot ? <Loader2 className="size-6 animate-spin" aria-hidden /> : <Camera className="size-6" aria-hidden />}
                            <span className="text-xs">{uploading === slot ? t("uploading") : label}</span>
                          </button>
                        )}
                      </div>
                      <p className="text-center text-xs font-medium text-foreground">{label}</p>
                      <input
                        ref={(el) => {
                          fileInputs.current[slot] = el;
                        }}
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        tabIndex={-1}
                        aria-hidden
                        data-slot={slot}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void upload(slot, file);
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {phase === "note" && (
            <>
              <label htmlFor="client-note" className="block text-xl font-semibold text-foreground">
                {t("noteTitle")}
              </label>
              <Textarea id="client-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("notePlaceholder")} rows={5} maxLength={2000} />
            </>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>

        <div className="sticky bottom-0 mt-6 flex gap-2 bg-background pb-2 pt-3">
          {q && !q.required && isEmpty(draft[q.id]) ? (
            <Button size="lg" variant="outline" className="flex-1" onClick={() => void advance()}>
              {t("skip")}
            </Button>
          ) : null}
          <Button size="lg" className="flex-1" disabled={busy || uploading !== null} onClick={() => void advance()}>
            {busy ? t("submitting") : isLast ? t("submit") : t("next")}
          </Button>
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto w-full max-w-md px-4">{children}</main>;
}

function QuestionInput({
  question: q,
  value,
  onChange,
  onEnter,
  t,
}: {
  question: CheckinQuestion;
  value: string | number | boolean | undefined;
  onChange: (v: string | number | boolean) => void;
  onEnter: () => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const id = `q-${q.id}`;
  if (q.type === "number") {
    return (
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode="decimal"
          autoFocus
          value={value === undefined ? "" : String(value)}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onEnter()}
          className="h-12 text-lg"
        />
        {q.unit && <span className="text-base text-muted-foreground">{q.unit}</span>}
      </div>
    );
  }
  if (q.type === "text") {
    return <Textarea id={id} autoFocus rows={4} maxLength={1000} placeholder={t("typeHere")} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} />;
  }
  if (q.type === "scale") {
    return (
      <div id={id} role="radiogroup" aria-label={q.label} className="space-y-2">
        <div className="grid grid-cols-5 gap-2">
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={value === n}
              onClick={() => onChange(n)}
              className={cn(
                "h-12 rounded-xl border text-base font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                value === n ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-muted",
              )}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>1 · {t("scaleLow")}</span>
          <span>10 · {t("scaleHigh")}</span>
        </div>
      </div>
    );
  }
  const options: { label: string; value: string | boolean }[] =
    q.type === "yesno" ? [{ label: t("yes"), value: true }, { label: t("no"), value: false }] : (q.options ?? []).map((o) => ({ label: o, value: o }));
  return (
    <div id={id} role="radiogroup" aria-label={q.label} className="space-y-2">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex min-h-12 w-full items-center rounded-xl border px-4 py-3 text-left text-base transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            value === o.value ? "border-primary bg-primary/10 font-medium text-foreground" : "border-border bg-card text-foreground hover:bg-muted",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
