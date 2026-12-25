import { type ReactNode, useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/_core/hooks/useAuth";
import { useLocation } from "wouter";
import { useToast } from "@/components/Notifications";
import { usePageMetadata } from "@/_core/hooks/usePageMetadata";

export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-lg px-4 py-8 sm:py-14">
      <div className="rounded-xl bg-card p-5 sm:p-9 border border-border shadow-sm [overflow-wrap:anywhere]">
        {children}
      </div>
    </div>
  );
}

const linkClass =
  "text-primary text-sm font-semibold hover:underline underline-offset-4";

export function PasswordField({
  id,
  label,
  current = false,
}: {
  id: string;
  label: string;
  current?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2 flex-wrap">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        {current && (
          <Link className={linkClass} href="/forgot-password">
            Forgot password?
          </Link>
        )}
      </div>
      <div className="relative">
        <Input
          id={id}
          required
          name={id}
          type={visible ? "text" : "password"}
          autoComplete={current ? "current-password" : "new-password"}
          minLength={current ? undefined : 8}
          className="h-11 pr-12"
        />
        <button
          className="absolute inset-y-0 right-0 grid place-items-center w-11 rounded-lg text-muted-foreground hover:text-foreground"
          type="button"
          aria-label={
            (visible ? "Hide " : "Show ") +
            (id === "confirm" ? "password confirmation" : "password")
          }
          onClick={() => setVisible(!visible)}
        >
          <Icon className="size-5" aria-hidden />
        </button>
      </div>
      {!current && id === "password" && (
        <p className="text-xs text-muted-foreground mt-1">
          Use at least 8 characters.
        </p>
      )}
    </div>
  );
}

export function AccountAccess({ register = false }: { register?: boolean }) {
  const toast = useToast();
  const [, setLocation] = useLocation();
  const { isAuthenticated } = useAuth();
  useEffect(() => {
    if (!isAuthenticated) return;
    const target = sessionStorage.getItem("redirect_after_login");
    sessionStorage.removeItem("redirect_after_login");
    toast.success(register ? "Account created" : "Signed in");
    setLocation(target && /^\/(?![\/\\])/.test(target) ? target : "/marketplace", { replace: true });
  }, [isAuthenticated, register, setLocation]);
  const [busy, setBusy] = useState<"email" | "google" | null>(null);
  const [problem, setProblem] = useState("");
  const action = register ? "Create account" : "Sign in";
  usePageMetadata(
    action,
    "Use your VIT student account to access the BorrowBox marketplace."
  );

  async function googleLogin() {
    setBusy("google");
    setProblem("");
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin + "/login",
          queryParams: { hd: "vitstudent.ac.in" },
        },
      });
      if (error) throw error;
    } catch {
      setProblem("Google sign-in is unavailable. Try again or use your student email.");
      setBusy(null);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email")).trim();
    const password = String(fields.get("password"));
    const name = String(fields.get("name")).trim();
    if (!email.toLowerCase().endsWith("@vitstudent.ac.in")) {
      setProblem("Enter your VIT email ending in @vitstudent.ac.in.");
      return;
    }
    if (register && !name) {
      setProblem("Enter your name.");
      return;
    }
    if (register && password !== fields.get("confirm")) {
      setProblem("Your passwords do not match. Check both fields.");
      return;
    }
    setBusy("email");
    setProblem("");
    try {
      const { data, error } = register
        ? await supabase.auth.signUp({
            email,
            password,
            options: { data: { full_name: name }, emailRedirectTo: window.location.origin + "/verify-email" },
          })
        : await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (register && !data.session) {
        setLocation("/verify-email?email=" + encodeURIComponent(email));
        return;
      }
      // The authorized generation handles success after the provider event.
      if (!data.session) setProblem("No active session. Verify your email and sign in again.");
    } catch (error) {
      const code = (error as { code?: string })?.code;
      setProblem(code === "email_not_confirmed"
        ? "Confirm your VIT email using the verification link before signing in."
        : code === "invalid_credentials" ? "Check your student email and password and try again."
        : code === "user_banned" ? "This account is banned. Contact support to appeal."
        : "Unable to continue. Check your details and connection, then retry or contact support.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <AuthCard>
      <h1 className="text-3xl font-bold tracking-tight mb-2">
        {register ? "Create your account" : "Welcome back"}
      </h1>
      <p className="text-muted-foreground mb-6 text-sm leading-relaxed">
        {register ? "Join" : "Sign in to"} the VIT Chennai marketplace with your{" "}
        <strong className="font-medium text-foreground">
          @vitstudent.ac.in
        </strong>{" "}
        account.
      </p>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={googleLogin}
        disabled={!!busy}
      >
        <svg aria-hidden="true" className="w-5 h-5" viewBox="0 0 24 24">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
          />
        </svg>
        {busy === "google" ? "Connecting..." : "Continue with Google"}
      </Button>
      <div className="my-5 text-xs text-muted-foreground flex items-center gap-3">
        <span className="h-px flex-1 bg-border" />
        or use email
        <span className="h-px flex-1 bg-border" />
      </div>
      <form onSubmit={submit} className="space-y-4">
        {register && (
          <div>
            <label
              htmlFor="name"
              className="block text-sm font-semibold mb-1.5"
            >
              Full name
            </label>
            <Input
              required
              name="name"
              id="name"
              autoComplete="name"
              className="h-11"
            />
          </div>
        )}
        <div>
          <label htmlFor="email" className="block text-sm font-semibold mb-1.5">
            Student email
          </label>
          <Input
            required
            type="email"
            name="email"
            id="email"
            placeholder="you@vitstudent.ac.in"
            autoComplete="username"
            className="h-11"
          />
        </div>
        <PasswordField id="password" label="Password" current={!register} />
        {register && <PasswordField id="confirm" label="Confirm password" />}
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={!!busy}>
          {busy === "email"
            ? register
              ? "Creating account..."
              : "Signing in..."
            : action}
        </Button>
      </form>
      <p className="text-center text-sm text-muted-foreground mt-6">
        {register ? "Already have an account?" : "New to BorrowBox?"}{" "}
        <Link className={linkClass} href={register ? "/login" : "/register"}>
          {register ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </AuthCard>
  );
}
