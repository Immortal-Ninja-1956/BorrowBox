import { useAuth } from "@/_core/hooks/useAuth";
import { usePageMetadata } from "@/_core/hooks/usePageMetadata";
import { Button } from "@/components/ui/button";
import { Brand } from "@/components/Navbar";
import { Link, Redirect } from "wouter";
import { ArrowRight, MapPin, Plus } from "lucide-react";
import { CategoryArt } from "@/components/CategoryArt";

const categories = [
  ["Books", "#efeaff"],
  ["Electronics", "#ffe9db"],
  ["Furniture", "#ddf4ec"],
  ["Clothing", "#ffeadf"],
  ["Sports", "#e2eeff"],
  ["Other", "#fff2cd"],
] as const;

const steps = [
  [
    "Find a listing",
    "Browse by category or search for what you need. Have something to sell? Add a photo, a price and a pickup spot.",
  ],
  [
    "Agree on a pickup",
    "Use chat or WhatsApp to settle the details and choose a public place on campus to meet.",
  ],
  [
    "Check the item and pay",
    "Inspect the item before confirming delivery. Follow the UPI and PIN steps in your deal to finish the exchange.",
  ],
];

export default function Home() {
  const { isAuthenticated } = useAuth();
  usePageMetadata(
    "Campus marketplace",
    "Buy, sell and borrow books, electronics, sports gear and more from fellow students at VIT Chennai."
  );

  if (isAuthenticated && window.location.hash !== "#how-it-works") {
    return <Redirect to="/marketplace" replace />;
  }

  return (
    <>
      <section className="container grid items-center gap-5 pt-10 pb-8 md:grid-cols-[1.08fr_1fr] md:gap-0 md:py-12 lg:py-14">
        <div>
          <p className="mb-5 inline-flex items-center gap-2 text-sm font-bold text-primary">
            <MapPin className="size-[18px]" aria-hidden="true" />
            VIT Chennai
          </p>
          <h1 className="text-[clamp(2.15rem,9.7vw,4.6rem)] font-bold leading-[1.07] tracking-[-0.036em] md:text-[clamp(2rem,5.25vw,4.5rem)]">
            Buy, sell &amp; borrow
            <br />
            <span className="relative inline-block text-primary">
              on campus.
              <svg
                aria-hidden="true"
                className="absolute top-[95%] left-[28%] w-[70%] text-[#ffb842]"
                viewBox="0 0 270 16"
                fill="currentColor"
              >
                <path d="M1 12Q106 -9 265 8Q277 12 257 13Q103 6 4 16Z" />
              </svg>
            </span>
          </h1>
          <p className="mt-7 max-w-[31rem] text-pretty text-base leading-relaxed text-muted-foreground lg:text-lg">
            Find textbooks, gadgets and more from fellow students, or list the
            gear you no longer use.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button
              size="lg"
              className="has-[>svg]:px-5 max-[410px]:w-full"
              asChild
            >
              <Link href="/marketplace">
                Browse marketplace{" "}
                <ArrowRight aria-hidden="true" className="size-5" />
              </Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="has-[>svg]:px-5 max-[410px]:w-full"
              asChild
            >
              <Link href="/create-post">
                <Plus aria-hidden="true" className="size-5" />
                List an item
              </Link>
            </Button>
          </div>
        </div>
        <img
          className="mx-auto w-full max-w-[420px] md:max-w-none"
          src="/illustrations/campus.svg"
          width="600"
          height="462"
          alt=""
          fetchPriority="high"
        />
      </section>
      <section className="container pb-14 lg:pb-20">
        <div className="mb-5 flex items-center justify-between gap-2 border-t pt-8">
          <h2 className="text-2xl font-bold tracking-[-0.035em] sm:text-[30px]">
            Browse categories
          </h2>
          <Link
            href="/marketplace"
            className="inline-flex min-h-11 shrink-0 items-center gap-2 text-sm font-bold text-primary hover:underline"
          >
            View all <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 sm:gap-4 lg:grid-cols-6">
          {categories.map(([name, color]) => (
            <Link
              key={name}
              href={`/marketplace?category=${name}`}
              style={{ backgroundColor: color }}
              className="group flex flex-col items-center gap-2 rounded-2xl py-5 text-[15px] font-bold text-[#211d35] hover:ring-2 hover:ring-primary"
            >
              <CategoryArt name={name} />
              {name}
            </Link>
          ))}
        </div>
      </section>
      <section id="how-it-works" className="border-y bg-card py-14 lg:py-20">
        <div className="container">
          <h2 className="font-bold">How it works</h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3">
            {steps.map(([title, description], i) => (
              <li key={title}>
                <span className="font-display text-lg font-semibold text-primary">
                  0{i + 1}
                </span>
                <h3 className="mt-2 mb-2 text-xl">{title}</h3>
                <p className="max-w-sm leading-relaxed text-muted-foreground">
                  {description}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </section>
      <footer className="container flex flex-wrap items-center justify-between gap-5 py-9">
        <Brand />
        <p className="text-sm text-muted-foreground">
          For students at VIT Chennai
        </p>
        <Link
          className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline"
          href="/register"
        >
          Create an account <ArrowRight className="size-4" />
        </Link>
      </footer>
    </>
  );
}
