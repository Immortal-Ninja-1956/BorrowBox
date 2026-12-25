import { z } from "zod";
import { isValidCurrencyFormat } from "./currency";

export const recordId = z.number().int().positive().max(2147483647);
export const conditions = ["New", "Like New", "Good", "Fair", "Poor"] as const;
export const upiId = z.string().trim().max(64).regex(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9]+$/, "Invalid UPI ID format (e.g. name@upi)");
export const upiName = z.string().trim().min(1).max(80);
export const textField = (max: number) => z.string().max(max).refine(v => !v.includes("\0"), "Invalid character");
export const requiredText = (max: number) => z.string().trim().min(1).pipe(textField(max));
export const listingFields = z.object({
  title: requiredText(255),
  description: textField(4000).optional(),
  amount: z.string().trim().refine(isValidCurrencyFormat, "Enter a positive price with up to two decimal places."),
  category: requiredText(100).optional(),
  condition: z.enum(conditions),
});
