import { Button } from "./ui/button";

export function QueryFailure({
  error,
  subject,
  retry,
}: {
  error?: { data?: { code?: string } | null } | null;
  subject: string;
  retry: () => void;
}) {
  const code = error?.data?.code;
  const message =
    code === "UNAUTHORIZED"
      ? "Sign in to continue."
      : code === "FORBIDDEN"
        ? "You do not have permission to view this information."
        : code === "NOT_FOUND"
          ? subject + " not found."
          : code === "TOO_MANY_REQUESTS"
            ? "Too many requests. Please wait before retrying."
            : "Could not load " + subject.toLowerCase() + ". Please try again.";
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 p-4">
      <span>{message}</span>
      <Button variant="outline" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}
