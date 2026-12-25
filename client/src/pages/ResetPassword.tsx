import { AuthCard, PasswordField } from "@/components/AuthCard";
import { Button } from "@/components/ui/button";

import { useLocation } from "wouter";
import { endSession } from "@/lib/sessionLifecycle";
import { sessions } from "@/lib/sessionStore";
import { supabase } from "@/lib/supabase";
import { ArrowLeft, KeyRound, CheckCircle, Loader2 } from "lucide-react";
import { useState, useEffect } from "react";
import { useToast } from "@/components/Notifications";

import { usePageMetadata } from "@/_core/hooks/usePageMetadata";

export default function ResetPassword() {
  const toast = useToast();
  const [, setLocation] = useLocation();

  usePageMetadata(
    "Reset password",
    "Create a new password for your BorrowBox account."
  );

  const [isLoading, setIsLoading] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);

  useEffect(() => {
    // When Supabase redirects the user back after clicking the reset link,
    // the URL contains a hash fragment like:
    //   /reset-password#access_token=...&type=recovery
    //
    // Supabase's client library automatically picks up this hash fragment
    // via onAuthStateChange and fires a PASSWORD_RECOVERY event with a valid session.
    // We listen for that event to know the user is authorized to reset their password.

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "PASSWORD_RECOVERY" && session) {
        setHasSession(true);
        setIsReady(true);
      } else if (event === "INITIAL_SESSION" && session) {
        // If user already has a session (e.g. page was refreshed after recovery),
        // we can still allow the reset.
        setHasSession(true);
        setIsReady(true);
      } else if (event === "INITIAL_SESSION" && !session) {
        // No session at all — invalid or expired link
        setHasSession(false);
        setIsReady(true);
      }
    });

    // Safety timeout: if no auth event fires within 5 seconds, show error state
    const timeout = setTimeout(() => {
      setIsReady(prev => {
        if (!prev) return true; // only set if not already ready
        return prev;
      });
    }, 5000);

    return () => {
      subscription.unsubscribe();
      clearTimeout(timeout);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const passwords = {
      password: String(fields.get("password")),
      confirm: String(fields.get("confirm")),
    };
    if (!passwords.password) {
      toast.error("Please enter a new password");
      return;
    }
    if (passwords.password.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    if (passwords.password !== passwords.confirm) {
      toast.error("Passwords do not match");
      return;
    }

    setIsLoading(true);
    const scope = sessions.snapshot();
    const { error } = await supabase.auth.updateUser({
      password: passwords.password,
    });
    setIsLoading(false);

    if (error) {
      toast.error(error.message);
    } else {
      setResetSuccess(true);
      toast.success("Password reset successfully!");
      // Sign out so they can log in fresh with the new password
      if (scope) await endSession(scope, "reset");
    }
  };

  // Loading state while we wait for Supabase to process the hash fragment
  if (!isReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="w-full max-w-md text-center">
          <Loader2 className="w-8 h-8 animate-spin text-primary mx-auto mb-4" />
          <p className="text-muted-foreground text-sm">
            Verifying your reset link...
          </p>
        </div>
      </div>
    );
  }

  return (
    <AuthCard>
      {resetSuccess ? (
        <div className="text-center py-4">
          <div className="w-12 h-12 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="w-6 h-6 text-green-600 dark:text-green-400" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">
            Password updated
          </h1>
          <p className="text-muted-foreground mb-6 text-sm">
            Your password has been reset successfully. You can now sign in with
            your new password.
          </p>
          <Button onClick={() => setLocation("/login")} className="w-full">
            Go to sign in
          </Button>
        </div>
      ) : !hasSession ? (
        <div className="text-center py-4">
          <div className="w-12 h-12 bg-red-100 dark:bg-red-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
            <KeyRound className="w-6 h-6 text-red-600 dark:text-red-400" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">
            Invalid reset link
          </h1>
          <p className="text-muted-foreground mb-6 text-sm">
            This password reset link is invalid, expired, or has already been
            used. Please request a new one.
          </p>
          <Button
            onClick={() => setLocation("/forgot-password")}
            className="w-full"
          >
            Request new link
          </Button>
        </div>
      ) : (
        <>
          <h1 className="text-2xl font-bold text-foreground mb-2">
            Create a new password
          </h1>
          <p className="text-muted-foreground mb-6 text-sm">
            Choose a strong new password that is at least 8 characters long.
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <PasswordField id="password" label="New password" />
            <PasswordField id="confirm" label="Confirm new password" />
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading ? "Resetting..." : "Reset password"}
            </Button>
          </form>
        </>
      )}

      <div className="mt-6 border-t border-border pt-4 text-center">
        <button
          onClick={() => setLocation("/login")}
          className="text-sm font-medium text-muted-foreground hover:text-foreground inline-flex items-center gap-1 bg-transparent border-none cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to sign in
        </button>
      </div>
    </AuthCard>
  );
}
