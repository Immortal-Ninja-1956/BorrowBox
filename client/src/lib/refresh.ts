import type { QueryClient, MutationKey } from "@tanstack/react-query";

const listing = ["items", "dashboard", "user.getPublicProfileById"];
const deal = [
  ...listing,
  "deals",
  "user.getProfileById",
  "admin.getStats",
  "admin.queues.frozen",
];
const effects: Record<string, string[]> = {
  "user.updateProfile": ["user.getProfile"],
  "items.create": [...listing, "admin.getStats"],
  "items.update": [...listing, "deals"],
  "items.delete": [...listing, "deals", "admin.getStats"],
  "items.report": ["admin.queues.reports", "admin.getReports"],
  "reviews.create": [...listing, "reviews", "user.getProfileById"],
  "admin.banUser": [...listing, "admin"],
  "admin.updateReportStatus": [
    "admin.queues.reports",
    "admin.getReports",
    "admin.getAuditLogs",
    "admin.queues.audit",
  ],
  "admin.updateRejectionStatus": [
    "admin.queues.rejections",
    "admin.getRejections",
    "admin.getAuditLogs",
    "admin.queues.audit",
  ],
  "admin.approveRejection": [...listing, "deals", "admin"],
  "admin.deleteItem": [...deal, "admin"],
  "admin.resolveFrozenDeal": [...deal, "admin"],
  "admin.deleteDeal": [...deal, "admin"],
  "admin.recomputeTrustScores": [
    ...listing,
    "user.getProfileById",
    "reviews",
    "admin",
  ],
};

// Match all parameter variants within this session. Only active queries refetch.
export async function refreshViews(client: QueryClient, key?: MutationKey) {
  if (!Array.isArray(key?.[0])) return;
  const path = key[0].join(".");
  const targets = path.startsWith("deals.") ? deal : effects[path];
  if (!targets) return;
  const filters = {
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => {
      const parts = queryKey[0];
      if (!Array.isArray(parts)) return false;
      const name = parts.join(".");
      return targets.some(
        target => name === target || name.startsWith(target + ".")
      );
    },
  };
  await client.cancelQueries(filters);
  await client.invalidateQueries(filters);
}
