import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePageMetadata } from "@/_core/hooks/usePageMetadata";

export default function NotFound() {
  usePageMetadata("Page not found", "The requested page could not be found.");

  return (
    <div className="container py-16 text-center sm:py-24">
      <p className="mb-3 font-display text-xl font-semibold text-primary">
        404
      </p>
      <h1>Page not found</h1>
      <p className="my-6 text-muted-foreground">
        Check the address or browse the latest listings on campus.
      </p>
      <Button asChild>
        <Link href="/marketplace">
          Browse marketplace <ArrowRight aria-hidden="true" />
        </Link>
      </Button>
    </div>
  );
}
