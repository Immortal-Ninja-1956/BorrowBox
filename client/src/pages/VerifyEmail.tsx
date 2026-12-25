import { AuthCard } from "@/components/AuthCard";
import { Button } from "@/components/ui/button";
import { useLocation } from "wouter";
import { supabase } from "@/lib/supabase";
import { Loader2, CheckCircle, Mail, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/Notifications";
import { useAuth } from "@/_core/hooks/useAuth";

import { usePageMetadata } from "@/_core/hooks/usePageMetadata";

export default function VerifyEmail() {
  const toast = useToast();
  const [, setLocation] = useLocation();
  const { isAuthenticated } = useAuth();
  const email = new URLSearchParams(window.location.search).get("email");

  usePageMetadata(
    "Verify Email",
    "Verify your campus email address to finalize your BorrowBox account registration."
  );
  const [resending, setResending] = useState(false);

  const handleResendEmail = async () => {
    if (!email) {
      toast.error("No email address to resend to");
      return;
    }
    setResending(true);
    const { error } = await supabase.auth.resend({
      type: "signup",
      options: { emailRedirectTo: window.location.origin + "/verify-email" },
      email,
    });
    setResending(false);

    if (error) {
      toast.error("Unable to resend verification. Please try again later.");
    } else {
      toast.success("Verification email resent!");
    }
  };

  return (
    <AuthCard>
      {isAuthenticated ? (
        <div className="text-center py-4">
          <div className="w-12 h-12 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="w-6 h-6 text-green-600 dark:text-green-400" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">
            Email verified
          </h1>
          <p className="text-muted-foreground mb-6 text-sm">
            Your email has been verified successfully. You're all set to start
            using BorrowBox.
          </p>
          <Button
            onClick={() => setLocation("/marketplace")}
            className="w-full"
          >
            Browse marketplace
          </Button>
        </div>
      ) : (
        <div className="text-center py-4">
          <div className="w-12 h-12 bg-blue-100 dark:bg-blue-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
            <Mail className="w-6 h-6 text-blue-600 dark:text-blue-400" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">
            Check your email
          </h1>
          <p className="text-muted-foreground mb-6 text-sm">
            {email ? (
              <>
                We sent a verification link to{" "}
                <strong className="text-foreground">{email}</strong>. Click the
                link in the email to verify your account.
              </>
            ) : (
              <>
                We sent a verification link to your email. Click the link to
                verify your account.
              </>
            )}
          </p>

          <div className="bg-muted/50 border border-border/50 p-4 rounded-lg text-xs text-muted-foreground text-left mb-6 space-y-2">
            <p>• The email may take a minute to arrive</p>
            <p>• Check your spam/junk folder if you don't see it</p>
            <p>• The link expires after 24 hours</p>
          </div>

          {email && (
            <Button
              variant="outline"
              className="w-full mb-3"
              onClick={handleResendEmail}
              disabled={resending}
            >
              {resending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Resending...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Resend verification email
                </>
              )}
            </Button>
          )}

          <p className="text-center text-sm text-muted-foreground mt-4">
            Wrong email?{" "}
            <button
              className="text-primary font-medium hover:underline bg-transparent border-none p-0 cursor-pointer"
              onClick={() => setLocation("/register")}
            >
              Back to Sign Up
            </button>
          </p>
        </div>
      )}
    </AuthCard>
  );
}
