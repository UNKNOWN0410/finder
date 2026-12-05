"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/client/api";

const NAV = [
  { href: "/", label: "Search" },
  { href: "/collections", label: "Collections" },
  { href: "/files", label: "Files" },
  { href: "/verify", label: "Verify" },
  { href: "/security", label: "Security" },
  { href: "/extension", label: "Extension" },
];

export function Header() {
  const pathname = usePathname();
  const session = useSession();

  return (
    <header className="sticky top-0 z-40 border-b border-ink-800/80 bg-ink-950/80 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-[1400px] items-center gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="group flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-xl border border-acid/40 bg-acid/10 font-mono text-sm font-bold text-acid">
            F
          </span>
          <span className="text-sm font-semibold tracking-tight text-paper">
            Finder
            <span className="ml-2 hidden font-mono text-[10px] font-normal uppercase tracking-[0.18em] text-ink-500 sm:inline">
              research with receipts
            </span>
          </span>
        </Link>

        <nav className="scroll-thin ml-auto flex max-w-[70vw] items-center gap-1 overflow-x-auto" aria-label="Primary">
          {NAV.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  active ? "bg-ink-800 text-paper" : "text-mute hover:bg-ink-900 hover:text-paper"
                }`}
                aria-current={active ? "page" : undefined}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="ml-2 flex items-center gap-2">
          {session.loading ? (
            <span className="h-7 w-24 animate-pulseSoft rounded-lg bg-ink-800" />
          ) : session.user ? (
            <>
              <span className="hidden max-w-[160px] truncate text-xs text-mute sm:inline" title={session.user.email}>
                {session.user.email}
              </span>
              <button type="button" className="btn-ghost btn px-2 py-1 text-xs" onClick={() => void session.logout()}>
                Sign out
              </button>
            </>
          ) : (
            <Link href="/login" className="btn px-2.5 py-1 text-xs">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
