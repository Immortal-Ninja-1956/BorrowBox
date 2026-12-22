import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Menu, X, Sun, Moon, LogOut, Plus } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useTheme } from "@/contexts/ThemeContext";
import { Button } from "@/components/ui/button";

export function Brand() {
  return (
    <Link
      href="/"
      className="inline-flex shrink-0 items-center gap-2 font-display text-[23px] font-bold tracking-[-0.05em] sm:text-[26px]"
    >
      <img src="/box.svg" width="36" height="36" alt="" />
      BorrowBox
    </Link>
  );
}

export default function Navbar() {
  const { user, logout, loading } = useAuth();
  const [path, navigate] = useLocation();
  const { theme, toggleTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    function close(event: Event) {
      if (!header.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
    };
  }, [open]);

  const links = [
    ["/marketplace", "Marketplace"],
    ...(user
      ? [
          ["/dashboard", "Dashboard"],
          ["/profile", "Profile"],
        ]
      : []),
    ...(user?.role === "admin" ? [["/admin", "Admin"]] : []),
  ];
  const linkStyle =
    "inline-flex min-h-11 items-center px-3 text-sm font-semibold hover:text-primary aria-[current=page]:text-primary";
  const navigation = (
    <>
      {links.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          aria-current={path === href ? "page" : undefined}
          className={linkStyle}
        >
          {label}
        </Link>
      ))}
      {!user && (
        <a href="/#how-it-works" className={linkStyle}>
          How it works
        </a>
      )}
    </>
  );
  const showListingLink = ![
    "/marketplace",
    "/dashboard",
    "/create-post",
  ].includes(path);
  const primary = user ? (
    showListingLink ? (
      <Button asChild>
        <Link href="/create-post">
          <Plus />
          List an item
        </Link>
      </Button>
    ) : null
  ) : (
    path !== "/register" && (
      <Button asChild>
        <Link href="/register">Sign up</Link>
      </Button>
    )
  );
  const secondary = user ? (
    <Button
      variant="ghost"
      onClick={async () => {
        await logout();
        navigate("/");
      }}
    >
      <LogOut />
      Sign out
    </Button>
  ) : (
    path !== "/login" && (
      <Link href="/login" className={linkStyle}>
        Sign in
      </Link>
    )
  );

  return (
    <header
      ref={header}
      onKeyDown={event => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
      onClick={event => {
        if ((event.target as Element).closest("a")) setOpen(false);
      }}
      className="sticky top-0 z-40 border-b bg-background"
    >
      <div className="container flex h-[72px] items-center gap-2 lg:gap-8">
        <Brand />
        <nav aria-label="Main" className="hidden gap-2 lg:flex">
          {navigation}
        </nav>
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}
          >
            {theme === "dark" ? (
              <Sun className="size-5" />
            ) : (
              <Moon className="size-5" />
            )}
          </Button>
          {!loading && (
            <div className="hidden items-center gap-3 lg:flex">
              {secondary}
              {primary}
            </div>
          )}
          {!loading && primary && (
            <div className="hidden min-[460px]:flex lg:hidden">{primary}</div>
          )}
          <Button
            ref={toggle}
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="mobile-links"
            onClick={() => setOpen(!open)}
          >
            {open ? <X className="size-6" /> : <Menu className="size-6" />}
          </Button>
        </div>
      </div>
      <nav
        hidden={!open}
        id="mobile-links"
        aria-label="Mobile"
        className="absolute inset-x-0 top-full max-h-[75dvh] overflow-auto border-y bg-card shadow-lg lg:hidden"
      >
        <div className="container flex flex-col items-start gap-1 py-4">
          {navigation}
          {secondary}
          <div className="mt-2 min-[460px]:hidden">{primary}</div>
        </div>
      </nav>
    </header>
  );
}
