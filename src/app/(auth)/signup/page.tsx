"use client";

import { PushupLogo } from "@/components/brand/pushup-mark";
import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  confirmSignUpAction,
  resendSignUpCodeAction,
  signInAction,
  signUpAction,
} from "@/lib/auth/actions";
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
import {
  CheckCircle,
  MailCheck,
  UsersRound,
} from "lucide-react";

type Step = "form" | "confirm" | "confirmed";

// `useSearchParams` opts the component out of static prerendering
// unless wrapped in Suspense — same pattern as /login.
export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupPageInner />
    </Suspense>
  );
}

function SignupPageInner() {
  const searchParams = useSearchParams();
  // When the user lands here from `/join/<token>` we carry the
  // invite token in the query so it survives the signup → email
  // code → sign-in round-trip, and send the verified user to
  // /join/<token> so they land on the redeem step instead of
  // /dashboard.
  const inviteToken = searchParams.get("invite");
  // `/login` sends an unconfirmed user here with `?email=…&confirm=1`
  // to enter (or re-request) their code.
  const confirmOnly = searchParams.get("confirm") === "1";
  const t = useTranslations("SignupPage");
  const authError = useAuthErrorMessage();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<Step>(
    confirmOnly && searchParams.get("email") ? "confirm" : "form",
  );

  const next = inviteToken
    ? `/join/${encodeURIComponent(inviteToken)}`
    : "/dashboard";
  const loginHref = inviteToken
    ? `/login?invite=${encodeURIComponent(inviteToken)}`
    : "/login";

  // Arriving from /login: the original code may be long gone, so ask
  // Cognito for a fresh one once.
  const resentOnArrival = useRef(false);
  useEffect(() => {
    if (step !== "confirm" || !confirmOnly || resentOnArrival.current) return;
    resentOnArrival.current = true;
    void resendSignUpCodeAction(email);
  }, [step, confirmOnly, email]);

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t("passwordsMismatch"));
      return;
    }

    if (!meetsPasswordPolicy(password)) {
      setError(t("passwordTooShort"));
      return;
    }

    setLoading(true);
    const result = await signUpAction({ email, password, name: fullName }).catch(
      () => null,
    );
    setLoading(false);

    if (!result?.ok) {
      setError(authError(result?.code ?? "unknown"));
      return;
    }
    // Cognito emails a verification code; collect it next. (A pool
    // that auto-confirms skips straight to signing in.)
    if (result.confirmed) {
      const signedIn = await signInAction(email, password).catch(() => null);
      if (signedIn?.ok) {
        window.location.href = next;
        return;
      }
      setStep("confirmed");
      return;
    }
    setStep("confirm");
  };

  // Confirm the code (when given) and, if we still hold the password,
  // sign in and go straight on; otherwise ask the user to sign in.
  const finish = async (verificationCode: string) => {
    setError(null);
    setNotice(null);
    setLoading(true);
    const result = await confirmSignUpAction(
      email,
      verificationCode,
      password || undefined,
    ).catch(() => null);
    if (!result?.ok) {
      setError(authError(result?.code ?? "unknown"));
      setLoading(false);
      return;
    }
    if (result.signedIn) {
      // Full page load so the middleware sees the new session cookies.
      window.location.href = next;
      return;
    }
    setLoading(false);
    setStep("confirmed");
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    await finish(code);
  };

  const handleResend = async () => {
    setError(null);
    setNotice(null);
    const result = await resendSignUpCodeAction(email).catch(() => null);
    if (!result?.ok) {
      setError(authError(result?.code ?? "unknown"));
      return;
    }
    setNotice(t("codeResent"));
  };

  if (step === "confirmed") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <Card className="w-full max-w-md border-border bg-card">
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
              <CheckCircle className="h-6 w-6 text-primary" />
            </div>
            <CardTitle className="text-xl text-foreground">
              {t("confirmedTitle")}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {t("confirmedDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href={loginHref}>
              <Button className="h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90">
                {t("signIn")}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (step === "confirm") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <Card className="w-full max-w-md border-border bg-card">
          <CardHeader className="items-center text-center">
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
              <MailCheck className="h-6 w-6 text-primary" />
            </div>
            <CardTitle className="text-xl text-foreground">
              {t("checkEmailTitle")}
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              {t.rich("codeSentDesc", {
                email,
                strong: (chunks) => (
                  <span className="text-foreground">{chunks}</span>
                ),
              })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleConfirm} className="flex flex-col gap-4">
              {error && (
                <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                  {error}
                </div>
              )}
              {notice && !error && (
                <div className="rounded-lg border border-primary/20 bg-primary/10 px-4 py-3 text-sm text-primary">
                  {notice}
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
              <Button
                type="submit"
                disabled={loading}
                className="mt-2 h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {loading ? t("verifying") : t("verify")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={handleResend}
                disabled={loading}
                className="text-muted-foreground hover:text-foreground"
              >
                {t("resendCode")}
              </Button>
            </form>
            <p className="mt-6 text-center text-sm text-muted-foreground">
              <Link href={loginHref} className="text-primary hover:text-primary/80">
                {t("backToSignIn")}
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md border-border bg-card">
        <CardHeader className="items-center text-center">
          {inviteToken ? (
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
              <UsersRound className="h-6 w-6 text-primary" />
            </div>
          ) : (
            <PushupLogo size={48} className="mb-2" />
          )}
          <CardTitle className="text-xl text-foreground">
            {inviteToken ? t("titleJoin") : t("title")}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {inviteToken ? t("descJoin") : t("desc")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSignup} className="flex flex-col gap-4">
            {error && (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="fullName" className="text-muted-foreground">
                {t("fullNameLabel")}
              </Label>
              <Input
                id="fullName"
                type="text"
                placeholder={t("fullNamePlaceholder")}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="email" className="text-muted-foreground">
                {t("emailLabel")}
              </Label>
              <Input
                id="email"
                type="email"
                placeholder={t("emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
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
                placeholder={t("confirmPasswordPlaceholder")}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="border-border bg-muted text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-primary/20"
              />
            </div>

            <Button
              type="submit"
              disabled={loading}
              className="mt-2 h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {loading ? t("creating") : t("submit")}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {t("haveAccount")}{" "}
            <Link
              href={
                inviteToken
                  ? `/login?invite=${encodeURIComponent(inviteToken)}`
                  : "/login"
              }
              className="text-primary hover:text-primary/80"
            >
              {t("signIn")}
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
