import { z } from "zod";
export const pageNumber = z.number().int().min(1).max(2147483647);
export function bounds(requested: number, total: number, size: number) {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(requested, pages);
  return { total, pages, page, offset: (page - 1) * size };
}
