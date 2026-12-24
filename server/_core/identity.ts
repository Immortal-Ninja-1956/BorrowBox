import { z } from "zod";
import { PublicError } from "./errors";

const institutionalEmail = z.string().max(320).email().regex(/@vitstudent\.ac\.in$/i);
const subject = z.string().uuid();
const confirmation = z.string().datetime({ offset: true });

export function isAllowedEmail(email: unknown): email is string {
  return institutionalEmail.safeParse(email).success;
}

// Only call with the provider's getUser result. User metadata and a generic
// confirmed_at (which can refer to a phone) do not establish email ownership.
export function verifiedIdentity(user: {
  id: string;
  email?: string;
  is_anonymous?: boolean;
  email_confirmed_at?: string;
}) {
  if (!subject.safeParse(user.id).success || user.is_anonymous) {
    throw new PublicError({
      code: "FORBIDDEN",
      message: "Invalid student identity. Sign in with your institutional account.",
    });
  }
  if (!isAllowedEmail(user.email)) {
    throw new PublicError({
      code: "FORBIDDEN",
      message: "Sign in with a valid @vitstudent.ac.in email address.",
    });
  }
  const verified = confirmation.safeParse(user.email_confirmed_at);
  if (!verified.success || !(Date.parse(verified.data) <= Date.now())) {
    throw new PublicError({
      code: "FORBIDDEN",
      message: "Verify your VIT email using the confirmation link, then sign in again.",
    });
  }
  return { subject: user.id.toLowerCase(), email: user.email.toLowerCase() };
}
