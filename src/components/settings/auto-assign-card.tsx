"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Globe2, Loader2, Plus, Shuffle, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { useNow } from "@/hooks/use-now";
import {
  normalizeAutoAssign,
  type AutoAssignSettings,
} from "@/lib/conversations/auto-assign-settings";
import { isOutOfOffice } from "@/lib/out-of-office";
import type { AccountMember } from "@/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/** A rule as edited: codes kept as the typed text until save. */
interface RuleDraft {
  codesText: string;
  agent_ids: string[];
}

const parseCodes = (text: string) =>
  [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((c) => c.replace(/\D/g, ""))
        .filter((c) => c.length >= 1 && c.length <= 4),
    ),
  ];

function toDraft(s: AutoAssignSettings) {
  return {
    ...s,
    rules: s.country_rules.map((r) => ({
      codesText: r.codes.map((c) => `+${c}`).join(", "),
      agent_ids: r.agent_ids,
    })) as RuleDraft[],
  };
}

function fromDraft(d: ReturnType<typeof toDraft>): AutoAssignSettings {
  return normalizeAutoAssign({
    enabled: d.enabled,
    mode: d.mode,
    only_online: d.only_online,
    agent_ids: d.agent_ids,
    country_rules: d.rules.map((r) => ({
      codes: parseCodes(r.codesText),
      agent_ids: r.agent_ids,
    })),
  });
}

/** Toggle chips, one per member. */
function MemberPicker({
  members,
  selected,
  onChange,
  disabled,
}: {
  members: AccountMember[];
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("Settings.autoAssign");
  const now = useNow();
  return (
    <div className="flex flex-wrap gap-1.5">
      {members.map((m) => {
        const on = selected.includes(m.user_id);
        const away = isOutOfOffice(m.out_of_office_until, now);
        return (
          <button
            key={m.user_id}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() =>
              onChange(
                on
                  ? selected.filter((id) => id !== m.user_id)
                  : [...selected, m.user_id],
              )
            }
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs transition-colors disabled:opacity-60",
              on
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:bg-muted",
            )}
          >
            {m.full_name || m.email || t("unnamed")}
            {away && (
              <span className="ml-1 text-amber-600 night:text-amber-400">
                · {t("away")}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Settings > Inbox: how new incoming chats are given to agents. */
export function AutoAssignCard() {
  const { accountId, canEditSettings } = useAuth();
  const t = useTranslations("Settings.autoAssign");
  const [saved, setSaved] = useState<AutoAssignSettings | null>(null);
  const [draft, setDraft] = useState<ReturnType<typeof toDraft> | null>(null);
  const [members, setMembers] = useState<AccountMember[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    Promise.all([
      createDataClient()
        .from("accounts")
        .select("auto_assign")
        .eq("id", accountId)
        .maybeSingle(),
      fetch("/api/account/members", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { members: [] }))
        .catch(() => ({ members: [] })),
    ]).then(([acc, mem]) => {
      if (cancelled) return;
      if (acc.error || !acc.data) {
        setUnavailable(true);
        return;
      }
      const s = normalizeAutoAssign(acc.data.auto_assign);
      setSaved(s);
      setDraft(toDraft(s));
      setMembers(
        ((mem.members ?? []) as AccountMember[]).filter((m) => m.role !== "viewer"),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const next = useMemo(() => (draft ? fromDraft(draft) : null), [draft]);
  const dirty = !!next && JSON.stringify(next) !== JSON.stringify(saved);
  const badRule = draft?.rules.some(
    (r) => parseCodes(r.codesText).length === 0 || r.agent_ids.length === 0,
  );

  if (unavailable || !draft) return null;
  const disabled = !canEditSettings || saving;
  const set = (patch: Partial<ReturnType<typeof toDraft>>) =>
    setDraft((d) => (d ? { ...d, ...patch } : d));
  const setRule = (i: number, patch: Partial<RuleDraft>) =>
    set({ rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  async function handleSave() {
    if (!accountId || !next || !dirty || badRule) return;
    setSaving(true);
    const { error } = await createDataClient()
      .from("accounts")
      .update({ auto_assign: next })
      .eq("id", accountId);
    setSaving(false);
    if (error) {
      toast.error(t("saveFailed"));
      return;
    }
    setSaved(next);
    setDraft(toDraft(next));
    toast.success(t("saveSuccess"));
  }

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Shuffle className="size-4 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription className="text-muted-foreground">
          {t("description")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
          <div>
            <p className="text-sm font-medium text-foreground">{t("enable")}</p>
            <p className="text-xs text-muted-foreground">{t("enableDesc")}</p>
          </div>
          <Switch
            checked={draft.enabled}
            onCheckedChange={(v) => set({ enabled: v })}
            disabled={disabled}
          />
        </div>

        <div className={cn("space-y-5", !draft.enabled && "opacity-60")}>
          <div className="grid gap-2 sm:max-w-sm">
            <Label className="text-muted-foreground">{t("mode")}</Label>
            <Select
              value={draft.mode}
              onValueChange={(v) => v && set({ mode: v as AutoAssignSettings["mode"] })}
            >
              <SelectTrigger disabled={disabled}>
                <SelectValue>{t(`mode_${draft.mode}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="round_robin">{t("mode_round_robin")}</SelectItem>
                <SelectItem value="least_busy">{t("mode_least_busy")}</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{t(`mode_${draft.mode}_desc`)}</p>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
            <div>
              <p className="text-sm font-medium text-foreground">{t("onlyOnline")}</p>
              <p className="text-xs text-muted-foreground">{t("onlyOnlineDesc")}</p>
            </div>
            <Switch
              checked={draft.only_online}
              onCheckedChange={(v) => set({ only_online: v })}
              disabled={disabled}
            />
          </div>

          <div className="space-y-2">
            <Label className="text-muted-foreground">{t("pool")}</Label>
            <p className="text-xs text-muted-foreground">{t("poolDesc")}</p>
            <MemberPicker
              members={members}
              selected={draft.agent_ids}
              onChange={(ids) => set({ agent_ids: ids })}
              disabled={disabled}
            />
          </div>

          <div className="space-y-3">
            <div>
              <Label className="flex items-center gap-1.5 text-muted-foreground">
                <Globe2 className="size-3.5" />
                {t("countryRules")}
              </Label>
              <p className="mt-1 text-xs text-muted-foreground">{t("countryRulesDesc")}</p>
            </div>
            {draft.rules.map((rule, i) => (
              <div key={i} className="space-y-2 rounded-md border border-border p-3">
                <div className="flex items-center gap-2">
                  <Input
                    value={rule.codesText}
                    onChange={(e) => setRule(i, { codesText: e.target.value })}
                    placeholder={t("codesPlaceholder")}
                    aria-label={t("codes")}
                    disabled={disabled}
                    className="sm:max-w-xs"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    aria-label={t("removeRule")}
                    onClick={() => set({ rules: draft.rules.filter((_, j) => j !== i) })}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                <MemberPicker
                  members={members}
                  selected={rule.agent_ids}
                  onChange={(ids) => setRule(i, { agent_ids: ids })}
                  disabled={disabled}
                />
                {(parseCodes(rule.codesText).length === 0 || rule.agent_ids.length === 0) && (
                  <p className="text-xs text-destructive">{t("ruleIncomplete")}</p>
                )}
              </div>
            ))}
            {canEditSettings && (
              <Button
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => set({ rules: [...draft.rules, { codesText: "", agent_ids: [] }] })}
              >
                <Plus className="size-4" />
                {t("addRule")}
              </Button>
            )}
          </div>

          <p className="text-xs text-muted-foreground">{t("outOfOfficeNote")}</p>
        </div>

        {canEditSettings ? (
          <Button onClick={handleSave} disabled={saving || !dirty || !!badRule}>
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {t("saving")}
              </>
            ) : (
              t("save")
            )}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">{t("adminOnly")}</p>
        )}
      </CardContent>
    </Card>
  );
}
