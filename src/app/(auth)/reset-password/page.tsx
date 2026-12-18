"use client";

// ============================================================
// /reset-password — second step of "forgot password".
//
// /forgot-password asks Cognito to email a reset code and sends the
// visitor here with `?email=`. They enter the code and a new password;
// on success we sign them in with it, so they land in the app.
// Arriving without `?email=` (bookmarked, typed) shows an email field
// too.
//
// Not gated by the middleware on purpose: it must be reachable
// signed-out, and a signed-in visitor must not be redirected away
// from the very page they need.
// ============================================================

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { resetPasswordAction } from "@/lib/auth/actions";
import { meetsPasswordPolicy } from "@/lib/auth/password-policy";
import { useAuthErrorMessage } from "@/hooks/use-auth-error-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CheckCircle, KeyRound } from "lucide-react";

type Status = "ready" | "done";

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordPageInner />
    </Suspense>
  );
}

function ResetPasswordPageInner() {
  const t = useTranslations("ResetPasswordPage");
  const authError = useAuthErrorMessage();
  const searchParams = useSearchParams();
  const emailFromLink = searchParams.get("email") ?? "";

  const [status, setStatus] = useState<Status>("ready");
  const [email, setEmail] = useState(emailFromLink);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t("passwordsMismatch"));
      return;
    }
    // Same policy as /signup.
    if (!meetsPasswordPolicy(password)) {
      setError(t("passwordTooShort"));
      return;
    }

    setSaving(true);
    const result = await resetPasswordAction(email, code, password).catch(
      () => null,
    );
    setSaving(false);

    if (!result?.ok) {
      setError(authError(result?.code ?? "unknown"));
      return;
    }
    setStatus("done");
  };

  if (status === "done") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <Card className="w-full max-w-md border-border bg-card">
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
              <CheckCircle className="h-6 w-6 text-primary" />
            </div>
            <CardTitle className="text-xl text-foreground">
              {t("successTitle")}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {t("successDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              className="h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={() => {
                // Full-page navigation, like /login: the middleware
                // gating /dashboard must see the session cookies on a
                // fresh top-level request, which a soft router.push
                // can race (issue #365).
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate full reload so the auth cookies reach the middleware
                window.location.href = "/dashboard";
              }}
            >
              {t("continueToDashboard")}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <KeyRound className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-xl text-foreground">{t("title")}</CardTitle>
          <CardDescription className="text-muted-foreground">
            {t("desc")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            )}

            {!emailFromLink && (
              <div className="flex flex-col gap-2">
                <Label htmlFor="email" className="text-muted-foreground">
                  {t("emailLabel")}
                </Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
                />
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="code" className="text-muted-foreground">
                {t("codeLabel")}
              </Label>
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder={t("codePlaceholder")}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-muted-foreground">
                {t("passwordLabel")}
              </Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                placeholder={t("passwordPlaceholder")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="confirmPassword" className="text-muted-foreground">
                {t("confirmPasswordLabel")}
              </Label>
              <Input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                placeholder={t("confirmPasswordPlaceholder")}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <Button
              type="submit"
              disabled={saving}
              className="mt-2 h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? t("saving") : t("submit")}
            </Button>
          </form>

          <div className="mt-6 flex justify-between text-sm">
            <Link
              href={
                email
                  ? `/forgot-password?email=${encodeURIComponent(email)}`
                  : "/forgot-password"
              }
              className="text-primary hover:text-primary/80"
            >
              {t("requestNewLink")}
            </Link>
            <Link
              href="/login"
              className="text-muted-foreground hover:text-foreground"
            >
              {t("backToSignIn")}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
