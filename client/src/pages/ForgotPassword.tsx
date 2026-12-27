import { AuthCard } from "@/components/AuthCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocation } from "wouter";
import { supabase } from "@/lib/supabase";
import { ArrowLeft, CheckCircle, Mail } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/Notifications";

import { usePageMetadata } from "@/_core/hooks/usePageMetadata";

export default function ForgotPassword() {
  const toast = useToast();
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);

  usePageMetadata(
    "Forgot Password",
    "Request a password reset link for your BorrowBox account."
  );

  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) {
      toast.error("Please enter your email address");
      return;
    }

    setIsLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setIsLoading(false);

    if (error) {
      toast.error(error.message);
    } else {
      setSubmitted(true);
      toast.success("Reset requested. Delivery is limited.");
    }
  };

  return (
    <AuthCard>
      {!submitted ? (
        <>
          <h1 className="text-2xl font-bold text-foreground mb-2 flex items-center gap-2">
            Reset password
          </h1>
          <p className="text-muted-foreground mb-6 text-sm">
            Recovery emails are currently limited. If you have linked your VIT Google account, you can also sign in with Google.
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="email"
                className="block text-sm font-medium text-foreground mb-1"
              >
                Student email
              </label>
              <Input
                id="email"
                name="email"
                required
                autoComplete="email"
                type="email"
                placeholder="you@vitstudent.ac.in"
                value={email}
                onChange={e => setEmail(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading ? "Sending link..." : "Send reset link"}
            </Button>
          </form>
        </>
      ) : (
        <div className="text-center py-4">
          <div className="w-12 h-12 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
            <CheckCircle className="w-6 h-6 text-green-600 dark:text-green-400" />
          </div>
          <h1 className="text-2xl font-bold text-foreground mb-2">
            Check your email
          </h1>
          <p className="text-muted-foreground mb-6 text-sm">
            If delivery is available, look for a reset link at{" "}
            <strong className="text-foreground">{email}</strong>. Open it in this same browser to choose a new password.
          </p>
          <div className="bg-muted/50 border border-border/50 p-4 rounded-lg text-xs text-muted-foreground text-left mb-6 space-y-2">
            <div className="flex items-start gap-2">
              <Mail className="w-4 h-4 mt-0.5 text-primary shrink-0" />
              <span>
                The email may take a minute to arrive. Check your spam folder if
                you don't see it.
              </span>
            </div>
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => setSubmitted(false)}
          >
            Try another email
          </Button>
        </div>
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
