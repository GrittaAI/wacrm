"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Loader2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SettingsPanelHead } from "@/components/settings/settings-panel-head";
import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { COACHING_SETTINGS_COLUMNS, resolveCoachingSettings } from "@/lib/coaching/settings";
import { defaultCheckinQuestions, questionIdFrom, validateQuestions, MAX_QUESTIONS } from "@/lib/coaching/forms";
import type { CheckinQuestion, CoachingSettings, CoachingSettingsRow, QuestionType } from "@/lib/coaching/types";
import { SELECT_CLASS } from "./make-client-sheet";

const TYPES: QuestionType[] = ["number", "scale", "text", "choice", "yesno"];

/** A question as edited: choices kept as the textarea's text. */
interface EditQuestion {
  key: string;
  id: string | null;
  label: string;
  type: QuestionType;
  required: boolean;
  unit: string;
  optionsText: string;
}

let keySeq = 0;
const toEdit = (q: CheckinQuestion): EditQuestion => ({
  key: `q${keySeq++}`,
  id: q.id,
  label: q.label,
  type: q.type,
  required: q.required,
  unit: q.unit ?? "",
  optionsText: (q.options ?? []).join("\n"),
});

function timeZones(current: string): string[] {
  let zones: string[] = [];
  try {
    zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    zones = [];
  }
  if (!zones.includes(current)) zones = [current, ...zones];
  return zones;
}

export function CoachingSettingsPanel() {
  const t = useTranslations("Coaching.settings");
  const tw = useTranslations("Coaching.weekdays");
  const tq = useTranslations("Coaching.defaultQuestions");
  const { accountId } = useAuth();
  const canEdit = useCan("edit-settings");

  const [settings, setSettings] = useState<CoachingSettings | null>(null);
  const [keywordsText, setKeywordsText] = useState("");
  const [formId, setFormId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<EditQuestion[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const defaults = useCallback(() => defaultCheckinQuestions((k) => tq(k)), [tq]);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createDataClient();
    const [s, f] = await Promise.all([
      db.from("coach_progress_settings").select(COACHING_SETTINGS_COLUMNS).eq("account_id", accountId).maybeSingle(),
      db.from("checkin_forms").select("id, questions").eq("account_id", accountId).eq("is_default", true).maybeSingle(),
    ]);
    const resolved = resolveCoachingSettings(s.data as CoachingSettingsRow | null);
    setSettings(resolved);
    setKeywordsText(resolved.mealKeywords.join(", "));
    const form = f.data as { id: string; questions: CheckinQuestion[] } | null;
    setFormId(form?.id ?? null);
    setQuestions((form?.questions?.length ? form.questions : defaults()).map(toEdit));
  }, [accountId, defaults]);

  useEffect(() => {
    // Fetches, then sets state when the data arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const zones = useMemo(() => timeZones(settings?.timezone ?? "Asia/Kolkata"), [settings?.timezone]);

  if (!settings) {
    return (
      <section className="max-w-2xl">
        <SettingsPanelHead title={t("title")} description={t("description")} />
        <div className="h-64 animate-pulse rounded-xl border border-border bg-muted/30" aria-hidden />
      </section>
    );
  }

  const set = <K extends keyof CoachingSettings>(key: K, value: CoachingSettings[K]) =>
    setSettings((s) => (s ? { ...s, [key]: value } : s));

  const editQ = (key: string, patch: Partial<EditQuestion>) => {
    setFormError(null);
    setQuestions((qs) => qs.map((q) => (q.key === key ? { ...q, ...patch } : q)));
  };
  const moveQ = (i: number, by: -1 | 1) =>
    setQuestions((qs) => {
      const next = [...qs];
      const [q] = next.splice(i, 1);
      next.splice(i + by, 0, q);
      return next;
    });

  function builtQuestions(): CheckinQuestion[] {
    const taken = new Set<string>();
    for (const q of questions) if (q.id) taken.add(q.id);
    return questions.map((q) => {
      const id = q.id ?? questionIdFrom(q.label || "question", taken);
      taken.add(id);
      const out: CheckinQuestion = { id, label: q.label.trim(), type: q.type, required: q.required };
      if (q.type === "number" && q.unit.trim()) out.unit = q.unit.trim();
      if (q.type === "choice") out.options = q.optionsText.split("\n").map((o) => o.trim()).filter(Boolean);
      return out;
    });
  }

  const ranges: [keyof CoachingSettings, number, number][] = [
    ["missedAfterHours", 1, 168],
    ["atRiskQuietDays", 1, 60],
    ["endingSoonDays", 1, 90],
  ];

  async function save() {
    if (!accountId || !settings) return;
    for (const [key, min, max] of ranges) {
      const v = settings[key] as number;
      if (!Number.isInteger(v) || v < min || v > max) {
        toast.error(t("alerts.range", { min, max }));
        return;
      }
    }
    const checked = validateQuestions(builtQuestions());
    if (!checked.ok) {
      const n = (checked.index ?? 0) + 1;
      setFormError(
        checked.error === "empty" ? t("form.errors.empty") : checked.error === "too_many" ? t("form.errors.tooMany") : t("form.errors.invalid", { n }),
      );
      return;
    }
    setSaving(true);
    const db = createDataClient();
    const keywords = [...new Set(keywordsText.split(",").map((k) => k.trim().toLowerCase()).filter(Boolean))];
    const row: CoachingSettingsRow & { account_id: string } = {
      account_id: accountId,
      food_diary_enabled: settings.foodDiaryEnabled,
      meal_keywords: keywords,
      meal_auto_reply: settings.mealAutoReply,
      checkin_weekday: settings.checkinWeekday,
      checkin_time: settings.checkinTime,
      checkin_reminder: settings.checkinReminder,
      missed_after_hours: settings.missedAfterHours,
      at_risk_quiet_days: settings.atRiskQuietDays,
      ending_soon_days: settings.endingSoonDays,
      timezone: settings.timezone,
    };
    const s = await db.from("coach_progress_settings").upsert(row, { onConflict: "account_id" });
    const f = formId
      ? await db.from("checkin_forms").update({ questions: checked.questions }).eq("id", formId)
      : await db
          .from("checkin_forms")
          .insert({ account_id: accountId, name: tq("formName"), questions: checked.questions, is_default: true })
          .select("id")
          .single();
    setSaving(false);
    if (s.error || f.error) {
      toast.error(t("saveFailed"));
      return;
    }
    toast.success(t("saved"));
    void load();
  }

  const disabled = !canEdit || saving;

  return (
    <section className="max-w-2xl space-y-4 animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title={t("title")}
        description={t("description")}
        action={
          canEdit ? (
            <Button onClick={() => void save()} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {saving ? t("saving") : t("save")}
            </Button>
          ) : undefined
        }
      />
      {!canEdit && <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{t("adminOnly")}</p>}

      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t("checkins.title")}</CardTitle>
          <CardDescription>{t("checkins.desc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="cs-day">{t("checkins.day")}</Label>
              <select id="cs-day" className={SELECT_CLASS} disabled={disabled} value={settings.checkinWeekday} onChange={(e) => set("checkinWeekday", Number(e.target.value))}>
                {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                  <option key={d} value={d}>
                    {tw(String(d))}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cs-time">{t("checkins.time")}</Label>
              <Input id="cs-time" type="time" disabled={disabled} value={settings.checkinTime} onChange={(e) => e.target.value && set("checkinTime", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cs-tz">{t("checkins.timezone")}</Label>
              <select id="cs-tz" className={SELECT_CLASS} disabled={disabled} value={settings.timezone} onChange={(e) => set("timezone", e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <SwitchRow id="cs-reminder" label={t("checkins.reminder")} checked={settings.checkinReminder} disabled={disabled} onChange={(v) => set("checkinReminder", v)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t("food.title")}</CardTitle>
          <CardDescription>{t("food.desc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <SwitchRow id="cs-food" label={t("food.enabled")} checked={settings.foodDiaryEnabled} disabled={disabled} onChange={(v) => set("foodDiaryEnabled", v)} />
          <SwitchRow
            id="cs-autoreply"
            label={t("food.autoReply")}
            hint={t("food.autoReplyHint")}
            checked={settings.mealAutoReply}
            disabled={disabled || !settings.foodDiaryEnabled}
            onChange={(v) => set("mealAutoReply", v)}
          />
          <div className="space-y-1.5">
            <Label htmlFor="cs-keywords">{t("food.keywords")}</Label>
            <Input id="cs-keywords" disabled={disabled || !settings.foodDiaryEnabled} value={keywordsText} onChange={(e) => setKeywordsText(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t("food.keywordsHint")}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t("alerts.title")}</CardTitle>
          <CardDescription>{t("alerts.desc")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          {(
            [
              ["missedAfterHours", "alerts.missedAfter", 1, 168],
              ["atRiskQuietDays", "alerts.quietDays", 1, 60],
              ["endingSoonDays", "alerts.endingSoon", 1, 90],
            ] as const
          ).map(([key, label, min, max]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`cs-${key}`} className="leading-snug">
                {t(label)}
              </Label>
              <Input
                id={`cs-${key}`}
                type="number"
                inputMode="numeric"
                min={min}
                max={max}
                disabled={disabled}
                value={Number.isFinite(settings[key]) ? settings[key] : ""}
                onChange={(e) => set(key, e.target.value === "" ? Number.NaN : Number(e.target.value))}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t("form.title")}</CardTitle>
          <CardDescription>{t("form.desc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ol className="space-y-3">
            {questions.map((q, i) => {
              const n = i + 1;
              return (
                <li key={q.key} className="rounded-xl border border-border p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">{t("form.question", { n })}</span>
                    {canEdit && (
                      <span className="flex items-center gap-0.5">
                        <Button variant="ghost" size="icon" className="size-8" aria-label={t("form.moveUp", { n })} disabled={i === 0} onClick={() => moveQ(i, -1)}>
                          <ArrowUp className="size-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={t("form.moveDown", { n })} disabled={i === questions.length - 1} onClick={() => moveQ(i, 1)}>
                          <ArrowDown className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-destructive hover:text-destructive"
                          aria-label={t("form.remove", { n })}
                          onClick={() => setQuestions((qs) => qs.filter((x) => x.key !== q.key))}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </span>
                    )}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-[1fr_160px]">
                    <div className="space-y-1">
                      <Label htmlFor={`${q.key}-label`} className="sr-only">
                        {t("form.label")}
                      </Label>
                      <Input id={`${q.key}-label`} placeholder={t("form.label")} disabled={!canEdit} value={q.label} maxLength={200} onChange={(e) => editQ(q.key, { label: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`${q.key}-type`} className="sr-only">
                        {t("form.type")}
                      </Label>
                      <select id={`${q.key}-type`} className={SELECT_CLASS} disabled={!canEdit} value={q.type} onChange={(e) => editQ(q.key, { type: e.target.value as QuestionType })}>
                        {TYPES.map((type) => (
                          <option key={type} value={type}>
                            {t(`form.types.${type}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {q.type === "number" && (
                    <div className="mt-2 max-w-[160px] space-y-1">
                      <Label htmlFor={`${q.key}-unit`} className="text-xs">
                        {t("form.unit")}
                      </Label>
                      <Input id={`${q.key}-unit`} disabled={!canEdit} value={q.unit} maxLength={12} onChange={(e) => editQ(q.key, { unit: e.target.value })} />
                    </div>
                  )}
                  {q.type === "choice" && (
                    <div className="mt-2 space-y-1">
                      <Label htmlFor={`${q.key}-options`} className="text-xs">
                        {t("form.options")}
                      </Label>
                      <Textarea id={`${q.key}-options`} rows={3} disabled={!canEdit} value={q.optionsText} onChange={(e) => editQ(q.key, { optionsText: e.target.value })} />
                    </div>
                  )}
                  <div className="mt-2 flex items-center gap-2">
                    <Switch id={`${q.key}-req`} checked={q.required} disabled={!canEdit} onCheckedChange={(v) => editQ(q.key, { required: v })} />
                    <Label htmlFor={`${q.key}-req`} className="text-sm font-normal">
                      {t("form.required")}
                    </Label>
                  </div>
                </li>
              );
            })}
          </ol>
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={questions.length >= MAX_QUESTIONS}
                onClick={() => setQuestions((qs) => [...qs, { ...toEdit({ id: "", label: "", type: "text", required: false }), id: null }])}
              >
                <Plus className="size-4" />
                {t("form.add")}
              </Button>
              <Button variant="ghost" onClick={() => setQuestions(defaults().map(toEdit))}>
                <RotateCcw className="size-4" />
                {t("form.reset")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
        </Label>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}
