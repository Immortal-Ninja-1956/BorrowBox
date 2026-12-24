import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { ErrorRequestHandler } from "express";

// Only intentionally authored client messages may cross the transport boundary.
export class PublicError extends TRPCError {}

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
