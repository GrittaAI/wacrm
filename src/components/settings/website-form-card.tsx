"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Check, Copy, Globe, Loader2, RefreshCw, TriangleAlert } from "lucide-react";

import { createDataClient } from "@/lib/data/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  buildFormSnippet,
  formEndpoint,
  originAllowed,
  parseOriginList,
  type SnippetLabels,
} from "@/lib/lead-source/website-form";

/** The most sites a form takes (website_forms_origins_check, migration 080). */
const MAX_SITES = 20;

/** A database error that says the list is full (update_website_form, round 4). */
function isListFull(error: { message?: string; code?: string } | null | undefined): boolean {
  return !!error && (error.code === "54000" || /website_form_list_full|origins_check/.test(error.message ?? ""));
}

/**
 * A site address with places a line may break (after "://", before each
 * dot and before the port), so a long address wraps at its parts on a
 * phone instead of mid-word.
 */
function SiteAddress({ site }: { site: string }) {
  const parts = site.split(/(?<=:\/\/)|(?=\.)|(?=:\d)/);
  return (
    <span className="font-medium" data-testid="website-form-refused-site">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          <span>{part}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** Stands for the site in the translated sentence, swapped for <SiteAddress>. */
const SITE_TOKEN = "\u2063SITE\u2063";

function refusedWords(sentence: string, site: string) {
  const at = sentence.indexOf(SITE_TOKEN);
  if (at < 0) return sentence;
  return (
    <>
      {sentence.slice(0, at)}
      <SiteAddress site={site} />
      {sentence.slice(at + SITE_TOKEN.length)}
    </>
  );
}

interface FormSettings {
  form_key: string;
  allowed_origins: string[];
  default_country_code: string | null;
  /** The last site whose posts were refused (migration 080), and how many were. */
  refused_origin?: string | null;
  refused_count?: number | null;
  refused_at?: string | null;
}

/**
 * Settings › Deals & currency › Website form (lead source "Website").
 * The code to paste on the coach's own site, which sends each form to
 * this account's public form address (/api/forms/<form key>). Owners
 * and admins only (the Deals section is theirs, and the database
 * functions check again, migration 080).
 */
export function WebsiteFormCard() {
  const t = useTranslations("LeadSource.settings");
  const tSnippet = useTranslations("LeadSource.snippet");
  const { accountId, canEditSettings } = useAuth();
  const [form, setForm] = useState<FormSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [origins, setOrigins] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [adding, setAdding] = useState(false);

  const apply = useCallback((row: FormSettings) => {
    setForm(row);
    setOrigins((row.allowed_origins ?? []).join("\n"));
    setCountryCode(row.default_country_code ?? "");
  }, []);

  useEffect(() => {
    if (!accountId || !canEditSettings) return;
    let live = true;
    void createDataClient()
      .rpc("website_form_settings", { p_account_id: accountId })
      .then(({ data, error }) => {
        if (!live) return;
        const row = Array.isArray(data) ? (data[0] as FormSettings | undefined) : undefined;
        if (error || !row) setFailed(true);
        else apply(row);
      });
    return () => {
      live = false;
    };
  }, [accountId, canEditSettings, apply]);

  const labels: SnippetLabels = useMemo(
    () => ({
      name: tSnippet("name"),
      phone: tSnippet("phone"),
      email: tSnippet("email"),
      message: tSnippet("message"),
      send: tSnippet("send"),
      sending: tSnippet("sending"),
      thanks: tSnippet("thanks"),
      failed: tSnippet("failed"),
      badPhone: tSnippet("badPhone"),
      badEmail: tSnippet("badEmail"),
      alreadyReceived: tSnippet("alreadyReceived"),
      busy: tSnippet("busy"),
    }),
    [tSnippet],
  );
  // Only built once the settings have loaded (in the browser), so reading the address here is safe.
  const appOrigin = typeof window === "undefined" ? "" : window.location.origin;
  const snippet = form && appOrigin ? buildFormSnippet({ endpoint: formEndpoint(appOrigin, form.form_key), labels }) : "";

  if (!canEditSettings) return null;

  const parsed = parseOriginList(origins);
  const cc = countryCode.trim().replace(/^\+/, "");
  const ccValid = cc === "" || /^[1-9]\d{0,3}$/.test(cc);
  const dirty =
    !!form &&
    (parsed.origins.join("\n") !== (form.allowed_origins ?? []).join("\n") || cc !== (form.default_country_code ?? ""));

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      toast.success(t("copied"));
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  async function save() {
    if (!accountId || parsed.invalid.length || !ccValid) return;
    if (parsed.origins.length > MAX_SITES) {
      toast.error(t("listFull"));
      return;
    }
    setSaving(true);
    const { data, error } = await createDataClient().rpc("update_website_form", {
      p_account_id: accountId,
      p_allowed_origins: parsed.origins,
      p_default_country_code: cc || null,
    });
    setSaving(false);
    const row = Array.isArray(data) ? (data[0] as FormSettings | undefined) : undefined;
    if (error || !row) {
      toast.error(isListFull(error) ? t("listFull") : t("saveFailed"));
      return;
    }
    apply(row);
    toast.success(t("saved"));
  }

  /**
   * "Add it" on the refused-site notice: the saved list plus that site
   * (anything typed but not saved stays in the box, unsaved); Dismiss
   * clears the notice and keeps the list. The database clears the
   * notice once its site is on the list.
   */
  async function addRefused(dismiss: boolean) {
    if (!accountId || !form) return;
    const saved = form.allowed_origins ?? [];
    const site = form.refused_origin;
    if (!dismiss && site && saved.length >= MAX_SITES) {
      toast.error(t("listFull"));
      return;
    }
    setAdding(true);
    const { data, error } = await createDataClient().rpc("update_website_form", {
      p_account_id: accountId,
      p_allowed_origins: dismiss || !site ? saved : [...saved, site],
      p_default_country_code: form.default_country_code ?? null,
      p_clear_refused: dismiss,
    });
    setAdding(false);
    const row = Array.isArray(data) ? (data[0] as FormSettings | undefined) : undefined;
    if (error || !row) {
      toast.error(isListFull(error) ? t("listFull") : t("saveFailed"));
      return;
    }
    // Keep what the person typed but hasn't saved; add the site to it.
    const typed = parseOriginList(origins).origins;
    setForm(row);
    if (!dismiss && site && !originAllowed(site, typed)) setOrigins([...typed, site].join("\n"));
    else if (!dirty) setOrigins((row.allowed_origins ?? []).join("\n"));
    toast.success(dismiss ? t("refusedDismissed") : t("refusedAdded", { site: site ?? "" }));
  }

  async function rotate() {
    if (!accountId) return;
    setRotating(true);
    const { data, error } = await createDataClient().rpc("rotate_website_form_key", { p_account_id: accountId });
    setRotating(false);
    setConfirmRotate(false);
    const row = Array.isArray(data) ? (data[0] as FormSettings | undefined) : undefined;
    if (error || !row) {
      toast.error(t("saveFailed"));
      return;
    }
    apply(row);
    toast.success(t("rotated"));
  }

  return (
    <Card className="mt-4" data-testid="website-form-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Globe className="size-4 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription className="text-muted-foreground">{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {failed ? (
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
        ) : !form || !snippet ? (
          <div className="space-y-3" aria-hidden>
            <Skeleton className="h-40 w-full rounded-lg" />
            <Skeleton className="h-9 w-32 rounded-lg" />
            <Skeleton className="h-16 w-full rounded-lg" />
          </div>
        ) : (
          <>
            {(form.allowed_origins ?? []).length === 0 && (
              // An empty list accepts no site (migration 080): say so up front.
              <div
                role="status"
                data-testid="website-form-off"
                className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground"
              >
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 night:text-amber-400" aria-hidden />
                <span>{t("offUntilSite")}</span>
              </div>
            )}
            {form.refused_origin &&
              (form.refused_count ?? 0) > 0 &&
              // A site on the list by now is no news (round 4, L-4).
              !originAllowed(form.refused_origin, form.allowed_origins ?? []) && (
              // Posts from a site not on the list were refused (migration
              // 080 keeps the last one): name it, so a lead isn't lost
              // silently, and let the owner add it in one click. On a
              // phone the buttons go under the words (round 4, L3).
              <div
                role="status"
                data-testid="website-form-refused"
                className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground max-md:flex-col"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600 night:text-amber-400" aria-hidden />
                  <span className="min-w-0 flex-1 break-words">
                    {refusedWords(t("refused", { site: SITE_TOKEN, count: form.refused_count ?? 0 }), form.refused_origin)}
                  </span>
                </div>
                <span className="flex shrink-0 flex-wrap gap-2 max-md:w-full max-md:pl-6">
                  <Button
                    size="sm"
                    onClick={() => void addRefused(false)}
                    disabled={adding}
                    data-testid="website-form-refused-add"
                    className="max-md:h-11 max-md:min-w-11 max-md:px-4"
                  >
                    {adding && <Loader2 className="size-3.5 animate-spin" />}
                    {t("refusedAdd")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void addRefused(true)}
                    disabled={adding}
                    data-testid="website-form-refused-dismiss"
                    className="max-md:h-11 max-md:min-w-11 max-md:px-4"
                  >
                    {t("refusedDismiss")}
                  </Button>
                </span>
              </div>
            )}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-muted-foreground">{t("codeLabel")}</Label>
                <Button variant="outline" size="sm" onClick={() => void copy()} data-testid="website-form-copy" className="max-md:h-11">
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  {copied ? t("copied") : t("copy")}
                </Button>
              </div>
              <pre
                data-testid="website-form-snippet"
                className="max-h-56 overflow-auto rounded-lg border border-border bg-muted p-3 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre"
              >
                {snippet}
              </pre>
              <p className="text-xs text-muted-foreground">{t("codeHelp")}</p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="website-form-origins" className="text-muted-foreground">
                {t("origins")}
              </Label>
              <Textarea
                id="website-form-origins"
                value={origins}
                onChange={(e) => setOrigins(e.target.value)}
                placeholder="https://yourwebsite.com"
                className="min-h-[64px] border-border bg-muted font-mono text-xs text-foreground"
                data-testid="website-form-origins"
              />
              {parsed.invalid.length > 0 ? (
                <p className="text-xs text-destructive">{t("originsInvalid", { list: parsed.invalid.join(", ") })}</p>
              ) : (
                <p className="text-xs text-muted-foreground">{t("originsHelp")}</p>
              )}
              <p className="text-xs text-muted-foreground" data-testid="website-form-builder-help">{t("originsBuilderHelp")}</p>
            </div>

            <div className="grid gap-2 sm:max-w-xs">
              <Label htmlFor="website-form-cc" className="text-muted-foreground">
                {t("countryCode")}
              </Label>
              <div className="flex items-center gap-1.5">
                <span className="text-sm text-muted-foreground">+</span>
                <Input
                  id="website-form-cc"
                  inputMode="numeric"
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value.replace(/[^\d+]/g, "").slice(0, 5))}
                  className="w-24 border-border bg-muted text-foreground"
                  data-testid="website-form-country-code"
                />
              </div>
              <p className={ccValid ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>
                {ccValid ? t("countryCodeHelp") : t("countryCodeInvalid")}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() => void save()}
                disabled={saving || !dirty || parsed.invalid.length > 0 || !ccValid}
                className="bg-primary text-primary-foreground hover:bg-primary/90 max-md:h-11"
                data-testid="website-form-save"
              >
                {saving && <Loader2 className="size-4 animate-spin" />}
                {t("save")}
              </Button>
              {confirmRotate ? (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2">
                  <p className="text-xs text-foreground">{t("rotateConfirm")}</p>
                  <Button size="sm" variant="destructive" onClick={() => void rotate()} disabled={rotating} className="max-md:h-11">
                    {rotating && <Loader2 className="size-3.5 animate-spin" />}
                    {t("rotateYes")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmRotate(false)} className="max-md:h-11">
                    {t("cancel")}
                  </Button>
                </div>
              ) : (
                <Button variant="ghost" onClick={() => setConfirmRotate(true)} className="text-muted-foreground max-md:h-11">
                  <RefreshCw className="size-4" />
                  {t("rotate")}
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
