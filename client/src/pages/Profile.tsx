import { endSession } from "@/lib/sessionLifecycle";
import { sessions } from "@/lib/sessionStore";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  ArrowLeft,
  Loader2,
  Star,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { StarRating } from "@/components/ui/star-rating";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { usePageMetadata } from "@/_core/hooks/usePageMetadata";

export default function Profile() {
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const scope = sessions.snapshot();
  const [confirmation, setConfirmation] = useState("");
  const deletion = trpc.user.deleteAccount.useMutation({
    onSuccess: () => { if (scope) void endSession(scope, "deleted"); },
  });

  usePageMetadata(
    "My Profile",
    "View and update your BorrowBox profile details, UPI settings, and student reviews."
  );
  const [formData, setFormData] = useState({
    upiId: "",
    upiName: "",
    whatsapp: "",
  });
  const [isOtpDialogOpen, setIsOtpDialogOpen] = useState(false);
  const [otpValue, setOtpValue] = useState("");

  // Fetch full profile from server (auth.me doesn't always include upiId etc on first load)
  const { data: serverProfile, isLoading: profileLoading } =
    trpc.user.getProfile.useQuery(undefined, { enabled: isAuthenticated });

  const { data: userReviewsData } = trpc.reviews.getByUser.useQuery(
    { userId: user?.id || 0 },
    { enabled: !!user?.id }
  );

  // Populate form once server profile loads
  useEffect(() => {
    if (serverProfile) {
      setFormData({
        upiId: serverProfile.upiId ?? "",
        upiName: serverProfile.upiName ?? "",
        whatsapp: serverProfile.whatsapp
          ? serverProfile.whatsapp.replace("+91", "")
          : "",
      });
    }
  }, [serverProfile]);

  const updateProfileMutation = trpc.user.updateProfile.useMutation({
    onSuccess: () => {
      toast.success("Profile updated successfully!");
      utils.user.getProfile.invalidate();
    },
    onError: error => {
      toast.error("Failed to update profile: " + error.message);
    },
  });

  const sendOtpMutation = trpc.user.sendWhatsAppOtp.useMutation({
    onSuccess: () => {
      toast.success(
        "Verification code sent! (Check console for simulated OTP)"
      );
      setIsOtpDialogOpen(true);
    },
    onError: error => toast.error(error.message),
  });

  const verifyOtpMutation = trpc.user.verifyWhatsAppOtp.useMutation({
    onSuccess: () => {
      toast.success("WhatsApp number verified successfully!");
      setIsOtpDialogOpen(false);
      setOtpValue("");
      utils.user.getProfile.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  if (authLoading || profileLoading) {
    return (
      <div className="min-h-screen bg-background auth-bg">
        <div className="border-b border-border bg-card">
          <div className="container py-4 flex items-center gap-4">
            <div className="w-8 h-8 skeleton-shimmer rounded-lg" />
            <div className="w-40 h-8 skeleton-shimmer rounded-xl" />
          </div>
        </div>
        <div className="container max-w-2xl py-8 space-y-6">
          <div className="bg-card border border-border rounded-xl p-6 space-y-4">
            <div className="w-48 h-6 skeleton-shimmer rounded-lg" />
            <div className="w-full h-10 skeleton-shimmer rounded-xl" />
            <div className="w-full h-10 skeleton-shimmer rounded-xl" />
          </div>
          <div className="bg-card border border-border rounded-xl p-6 space-y-4">
            <div className="w-48 h-6 skeleton-shimmer rounded-lg" />
            <div className="w-full h-10 skeleton-shimmer rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <h2 className="text-2xl font-bold mb-4 text-foreground">
            Sign in to update your profile
          </h2>
          <Button onClick={() => setLocation("/")} variant="outline">
            Go to Home
          </Button>
        </div>
      </div>
    );
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.upiId.trim()) {
      toast.error("Please enter your UPI ID");
      return;
    }

    if (!formData.upiName.trim()) {
      toast.error("Please enter your UPI name");
      return;
    }

    if (!formData.whatsapp.trim()) {
      toast.error("Please enter your WhatsApp number");
      return;
    }

    const cleanPhone = "+91" + formData.whatsapp.replace(/\s+/g, "");
    const phoneRegex = /^\+\d{10,15}$/;

    if (!phoneRegex.test(cleanPhone)) {
      toast.error("WhatsApp number must be valid");
      return;
    }

    updateProfileMutation.mutate({
      ...formData,
      whatsapp: cleanPhone,
    });
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: value,
    }));
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="border-b border-border bg-card">
        <div className="container py-4 flex items-center gap-4">
          <Button
            variant="ghost"
            size="sm"
            aria-label="Back to dashboard"
            onClick={() => setLocation("/dashboard")}
          >
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <h1 className="text-2xl font-bold text-foreground">Your profile</h1>
        </div>
      </div>

      {/* Form */}
      <div className="container max-w-2xl py-12">
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Basic Info */}
          <div className="bg-card border border-border rounded-xl p-5 sm:p-6">
            <h2 className="text-lg font-bold text-foreground mb-4">
              Account information
            </h2>
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="fullName"
                  className="block text-sm font-semibold text-foreground mb-2"
                >
                  Name
                </label>
                <Input
                  id="fullName"
                  value={user?.name || ""}
                  disabled
                  className="w-full"
                />
              </div>
              <div>
                <label
                  htmlFor="email"
                  className="block text-sm font-semibold text-foreground mb-2"
                >
                  Email
                </label>
                <Input
                  id="email"
                  value={user?.email || ""}
                  disabled
                  className="w-full"
                />
              </div>
            </div>

            {/* Trust Score Section */}
            {userReviewsData && (
              <div className="mt-6 pt-6 border-t border-border">
                <h3 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                  <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                  Your Trust Score
                </h3>
                <div className="flex items-center gap-3 bg-muted p-4 rounded-lg">
                  <div className="text-3xl font-bold text-foreground">
                    {userReviewsData.trustScore.averageRating}
                  </div>
                  <div>
                    <StarRating
                      rating={Math.round(
                        Number(userReviewsData.trustScore.averageRating)
                      )}
                      disabled
                      size={16}
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Based on {userReviewsData.trustScore.totalReviews} reviews
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Payment Details */}
          <div className="bg-card border border-border rounded-xl p-5 sm:p-6">
            <h2 className="text-lg font-bold text-foreground mb-4">
              Payment details for sellers
            </h2>
            <p className="text-muted-foreground text-sm mb-4">
              These details are used to generate UPI QR codes for payment
              collection after delivery confirmation.
            </p>

            <div className="space-y-4">
              {/* UPI ID */}
              <div>
                <label
                  htmlFor="upiId"
                  className="block text-sm font-semibold text-foreground mb-2"
                >
                  UPI ID *
                </label>
                <Input
                  required
                  id="upiId"
                  name="upiId"
                  value={formData.upiId}
                  onChange={handleChange}
                  placeholder="e.g., yourname@upi"
                  className="w-full"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Your UPI ID for receiving payments
                </p>
              </div>

              {/* UPI Name */}
              <div>
                <label
                  htmlFor="upiName"
                  className="block text-sm font-semibold text-foreground mb-2"
                >
                  UPI Name *
                </label>
                <Input
                  required
                  id="upiName"
                  name="upiName"
                  value={formData.upiName}
                  onChange={handleChange}
                  placeholder="e.g., Your Name"
                  className="w-full"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Name associated with your UPI account
                </p>
              </div>
            </div>
          </div>

          {/* Contact Details */}
          <div className="bg-card border border-border rounded-xl p-5 sm:p-6">
            <h2 className="text-lg font-bold text-foreground mb-4">
              Contact details for sellers
            </h2>
            <p className="text-muted-foreground text-sm mb-4">
              Buyers will use this WhatsApp number to contact you about your
              listings.
            </p>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label
                  htmlFor="whatsapp"
                  className="block text-sm font-semibold text-foreground"
                >
                  WhatsApp Number *
                </label>
                {(serverProfile as any)?.whatsapp &&
                (serverProfile as any)?.whatsappVerified ? (
                  <span className="flex items-center text-xs font-medium text-green-700 dark:text-green-400 bg-green-100 dark:bg-green-900/40 px-2 py-1 rounded-full">
                    <CheckCircle2 className="w-3 h-3 mr-1" />
                    Verified
                  </span>
                ) : (serverProfile as any)?.whatsapp ? (
                  <span className="flex items-center text-xs font-medium text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/40 px-2 py-1 rounded-full">
                    <AlertCircle className="w-3 h-3 mr-1" />
                    Unverified
                  </span>
                ) : null}
              </div>
              <div className="flex rounded-md shadow-sm">
                <span className="inline-flex items-center px-3 rounded-l-md border border-r-0 border-input bg-muted text-muted-foreground sm:text-sm font-semibold">
                  +91
                </span>
                <Input
                  required
                  id="whatsapp"
                  name="whatsapp"
                  value={formData.whatsapp}
                  onChange={handleChange}
                  placeholder="9876543210"
                  className="w-full rounded-l-none"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="tel-national"
                />
              </div>
              <div className="flex items-center justify-between mt-1">
                <p className="text-xs text-muted-foreground">
                  Local 10-digit number
                </p>
                {(serverProfile as any)?.whatsapp &&
                  !(serverProfile as any)?.whatsappVerified &&
                  formData.whatsapp ===
                    (serverProfile as any).whatsapp.replace("+91", "") && (
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 text-xs text-blue-600 dark:text-blue-400"
                      onClick={() => sendOtpMutation.mutate()}
                      disabled={sendOtpMutation.isPending}
                    >
                      {sendOtpMutation.isPending ? "Sending..." : "Verify Now"}
                    </Button>
                  )}
              </div>
            </div>
          </div>

          {/* Submit Button */}
          <div className="flex gap-4">
            <Button
              type="submit"
              className="flex-1"
              disabled={updateProfileMutation.isPending}
            >
              {updateProfileMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setLocation("/dashboard")}
            >
              Cancel
            </Button>
          </div>
        </form>

        <section className="mt-8 rounded-xl border p-5">
          <h2 className="text-lg font-bold">Delete BorrowBox account</h2>
          <p className="my-3 text-sm">
            This permanently blocks your BorrowBox identity on all devices, removes your profile,
            contact and payment details, and retires unsold listings. Listing records, messages,
            transactions and reviews remain. We retain your identity ID and a protected email
            reservation to prevent automatic reenrollment. Your Supabase login remains separate.
          </p>
          <label className="text-sm font-semibold" htmlFor="confirm-deletion">Type DELETE to confirm</label>
          <Input id="confirm-deletion" autoComplete="off" value={confirmation}
            onChange={event => setConfirmation(event.target.value)} className="my-3" />
          {deletion.error && <p className="mb-3 text-destructive" role="alert">{deletion.error.message}</p>}
          <Button variant="destructive" disabled={confirmation !== "DELETE" || deletion.isPending}
            onClick={() => deletion.mutate({ confirm: "DELETE" })}>
            {deletion.isPending ? "Deleting…" : "Permanently delete account"}
          </Button>
        </section>

        {/* Recent Reviews List */}
        {userReviewsData && userReviewsData.reviews.length > 0 && (
          <div className="bg-card border border-border rounded-lg p-6 mt-8">
            <h2 className="text-lg font-bold text-foreground mb-4">
              Recent Reviews
            </h2>
            <div className="space-y-4">
              {userReviewsData.reviews.map(review => (
                <div
                  key={review.id}
                  className="border-b border-border last:border-0 pb-4 last:pb-0"
                >
                  <div className="flex items-center justify-between mb-2">
                    <StarRating rating={review.rating} disabled size={14} />
                    <span className="text-xs text-muted-foreground">
                      {new Date(review.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  {review.comment && (
                    <p className="text-sm text-foreground italic">
                      "{review.comment}"
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground mt-2 font-medium">
                    From {review.role === "buyer" ? "Buyer" : "Seller"}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* OTP Verification Dialog */}
      <Dialog open={isOtpDialogOpen} onOpenChange={setIsOtpDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verify WhatsApp Number</DialogTitle>
            <DialogDescription>
              Enter the 6-digit verification code sent to your WhatsApp number.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center justify-center space-y-6 py-6">
            <InputOTP
              aria-label="WhatsApp verification code"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpValue}
              onChange={setOtpValue}
            >
              <InputOTPGroup>
                <InputOTPSlot index={0} />
                <InputOTPSlot index={1} />
                <InputOTPSlot index={2} />
                <InputOTPSlot index={3} />
                <InputOTPSlot index={4} />
                <InputOTPSlot index={5} />
              </InputOTPGroup>
            </InputOTP>
            <Button
              className="w-full max-w-[200px]"
              disabled={otpValue.length !== 6 || verifyOtpMutation.isPending}
              onClick={() => verifyOtpMutation.mutate({ otp: otpValue })}
            >
              {verifyOtpMutation.isPending ? "Verifying..." : "Verify Code"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
