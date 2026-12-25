import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { ErrorRequestHandler } from "express";

// Only intentionally authored client messages may cross the transport boundary.
export class PublicError extends TRPCError {}

export function authenticationStatus(error: unknown) {
  if (error instanceof PublicError) {
    if (error.code === "UNAUTHORIZED") return 401;
    if (error.code === "FORBIDDEN") return 403;
  }
  return 503;
}

// Only these fixed, non-diagnostic messages may reach clients on auth outages.
const authFailures = {
  verify: "Sign-in service unavailable. Please try again later.",
  account: "BorrowBox could not open your account. Retry later or contact support.",
  revoke: "Session revocation could not be confirmed. Please retry sign-out.",
};

export class AuthUnavailable extends PublicError {
  constructor(readonly operation: keyof typeof authFailures) {
    super({ code: "SERVICE_UNAVAILABLE", message: authFailures[operation] });
  }
}

export function logFailure(operation: string, status = 500) {
  const requestId = randomUUID();
  console.error({ operation, status, requestId });
  return requestId;
}

export const apiError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (res.headersSent) {
    res.end();
    return;
  }
  const status = error?.status === 413 ? 413 : error?.status === 400 ? 400 : 500;
  res.status(status).json({
    error: status === 500 ? "Request failed." : "Invalid request.",
    requestId: logFailure("http", status),
  });
};
