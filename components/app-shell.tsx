"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ChefHat, House, LogOut, Plus, Refrigerator, Search, Settings, ShoppingBasket, Wallet, type LucideIcon } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { memberName, useHousehold } from "@/lib/household";
import { useShoppingList } from "@/lib/shopping";
import { cn } from "@/lib/utils";
import { Avatar } from "./avatar";
import { useCapture } from "./capture";
import { useCommandBar } from "./command-bar";
import { Logo } from "./logo";
import { useSignOut } from "./sign-out";
import { SyncStatus } from "./sync-status";
import { Button } from "./ui";

type NavItem = { href: string; label: string; short: string; icon: LucideIcon; match?: (p: string) => boolean };

const NAV: NavItem[] = [
  { href: "/", label: "Today", short: "Today", icon: House },
  { href: "/kitchen", label: "Kitchen", short: "Kitchen", icon: Refrigerator, match: (p) => p.startsWith("/kitchen") || p === "/check-in" },
  { href: "/shopping", label: "Shopping list", short: "List", icon: ShoppingBasket },
  { href: "/recipes", label: "Recipes", short: "Recipes", icon: ChefHat },
  { href: "/spending", label: "Spending & prices", short: "Spending", icon: Wallet },
  // Household lives in Settings (Settings → Household)
  { href: "/settings", label: "Settings", short: "Settings", icon: Settings, match: (p) => p === "/settings" || p === "/household" },
];
const byHref = (h: string) => NAV.find((n) => n.href === h)!;
const isActive = (n: NavItem, p: string) => (n.match ? n.match(p) : p === n.href);

/** Screens shown full-screen, without the app's navigation. */
const FULL_SCREEN = new Set(["/store"]);

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const { data: household } = useHousehold();
  const { data: list } = useShoppingList();
  const { openCapture } = useCapture();
  const { openCommand } = useCommandBar();
  const signOut = useSignOut();
  const toBuy = list?.filter((e) => !e.checked).length ?? 0;
  const members = household?.members ?? [];

  if (FULL_SCREEN.has(pathname)) return <>{children}</>;

  return (
    <div className="min-h-dvh md:pl-[17rem]">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      {/* Laptop sidebar: a deep larder-green spine, with the content on paper beside it. */}
      <aside aria-label="Sidebar" className="no-scrollbar fixed inset-y-0 left-0 z-30 hidden w-[17rem] flex-col overflow-y-auto bg-emerald-950 p-4 text-emerald-50 md:flex">
        <span className="dot-paper pointer-events-none absolute inset-0 opacity-[0.07]" aria-hidden />
        <div className="relative flex min-h-full flex-col">
          <Link href="/" aria-label="Pantrio home" className="rounded-xl">
            <Logo className="px-2 py-1" textClassName="text-white" />
          </Link>
          <p className="mt-1 border-b border-white/10 px-2 pb-4 font-display text-sm italic text-emerald-100/65">A register of what&apos;s at home.</p>
          <Button variant="accent" className="mt-4 w-full justify-start" onClick={() => openCapture()} aria-label="Add: receipt, barcode, voice or type">
            <Plus className="size-4" /> Add{" "}
            <span className="ml-auto text-[10px] font-bold text-emerald-950">receipt · barcode · voice</span>
          </Button>
          <nav aria-label="Main" className="mt-4 space-y-1">
            {NAV.map((n) => {
              const Icon = n.icon;
              const active = isActive(n, pathname);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-3 rounded-lg border-l-[3px] px-3 py-2.5 text-sm font-bold transition",
                    active ? "border-amber-400 bg-white/10 text-white" : "border-transparent text-emerald-100/70 hover:bg-white/5 hover:text-white",
                  )}
                >
                  <Icon className={cn("size-[18px]", active && "text-amber-300")} aria-hidden />
                  <span className="flex-1">{n.label}</span>
                  {n.href === "/shopping" && toBuy > 0 && <span className="rounded-md bg-amber-400 px-1.5 text-[11px] font-extrabold tabular-nums text-emerald-950" aria-label={`${toBuy} to buy`}>{toBuy}</span>}
                  {n.href === "/settings" && members.length > 1 && (
                    <span className="flex -space-x-1.5" aria-hidden>
                      {members.slice(0, 3).map((m) => (
                        <Avatar key={m.user_id} id={m.user_id} name={memberName(m)} className="size-5 text-[9px] ring-2 ring-emerald-950" />
                      ))}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <button
            type="button"
            onClick={() => openCommand()}
            aria-keyshortcuts="Meta+K Control+K"
            className="mt-4 flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 text-left text-sm font-semibold text-emerald-100/70 transition hover:border-white/20 hover:bg-white/10 hover:text-white"
          >
            <Search className="size-4" aria-hidden />
            <span className="flex-1">Ask or do anything</span>
            <kbd className="rounded-md border border-white/15 px-1.5 text-[11px]">⌘K</kbd>
          </button>
          <div className="mt-auto border-t border-white/10 pt-4">
            <SyncStatus className="mb-3 w-full justify-center" />
            {household && <p className="truncate px-3 text-xs font-bold text-emerald-50">{household.name}</p>}
            <p className="truncate px-3 text-xs text-emerald-100/55">{user?.email}</p>
            <button
              type="button"
              onClick={() => void signOut()}
              className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-emerald-100/65 transition hover:bg-white/5 hover:text-white"
            >
              <LogOut className="size-4" aria-hidden /> Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Phone header */}
      <header className="flex h-16 items-center justify-between gap-2 border-b border-zinc-200/80 px-4 pt-[env(safe-area-inset-top)] md:hidden dark:border-zinc-800">
        <Link href="/" aria-label="Pantrio home" className="shrink-0 rounded-xl">
          {/* Icon only on small phones, so the header buttons fit */}
          <Logo textClassName="max-[379px]:hidden" />
        </Link>
        <div className="flex min-w-0 items-center gap-1 [&>*:not(:first-child)]:shrink-0">
          <SyncStatus />
          <button type="button" aria-label="Search or tell Pantrio" onClick={() => openCommand()} className="grid size-11 place-items-center rounded-lg text-zinc-600 transition hover:bg-white hover:text-emerald-800 dark:text-zinc-300 dark:hover:bg-zinc-900">
            <Search className="size-5" aria-hidden />
          </button>
          <Link href="/spending" aria-label="Spending and prices" aria-current={pathname === "/spending" ? "page" : undefined} className={cn("grid size-11 place-items-center rounded-lg text-zinc-600 transition hover:bg-white hover:text-emerald-800 dark:text-zinc-300 dark:hover:bg-zinc-900", pathname === "/spending" && "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300")}>
            <Wallet className="size-5" aria-hidden />
          </Link>
          <Link
            href="/settings"
            aria-label="Settings"
            aria-current={pathname === "/settings" ? "page" : undefined}
            className={cn("grid size-11 place-items-center rounded-lg text-zinc-600 transition hover:bg-white hover:text-emerald-800 dark:text-zinc-300 dark:hover:bg-zinc-900", pathname === "/settings" && "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300")}
          >
            <Settings className="size-5" aria-hidden />
          </Link>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl scroll-mt-24 px-4 pb-32 outline-none md:px-8 md:pb-14 md:pt-10">{children}</main>

      {/* Phone tab bar: Today · Kitchen · (+) · List · Recipes */}
      {/* No blur: a blurred bar over moving content is repainted on every scroll frame, which makes phones stutter */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-emerald-950 bg-white pb-[env(safe-area-inset-bottom)] md:hidden dark:border-emerald-800 dark:bg-zinc-950">
        <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center">
          <TabLink item={byHref("/")} pathname={pathname} />
          <TabLink item={byHref("/kitchen")} pathname={pathname} />
          <button type="button" onClick={() => openCapture()} aria-label="Add: receipt, barcode, voice or type" className="flex justify-center rounded-2xl">
            <span className="-mt-7 grid size-14 place-items-center rounded-full border-2 border-emerald-950 bg-amber-400 text-emerald-950 shadow-[0_3px_0_0_rgba(6,37,36,0.4)] transition active:translate-y-px">
              <Plus className="size-7" aria-hidden />
            </span>
          </button>
          <TabLink item={byHref("/shopping")} pathname={pathname} badge={toBuy} />
          <TabLink item={byHref("/recipes")} pathname={pathname} />
        </div>
      </nav>
    </div>
  );
}

function TabLink({ item, pathname, badge = 0 }: { item: NavItem; pathname: string; badge?: number }) {
  const Icon = item.icon;
  const active = isActive(item, pathname);
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      aria-label={badge > 0 ? `${item.label}, ${badge > 9 ? "9+" : badge} to buy` : item.label}
      className={cn("relative flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-bold transition", active ? "text-emerald-800 dark:text-emerald-300" : "text-zinc-500")}
    >
      <Icon className="size-6" strokeWidth={active ? 2.3 : 1.8} aria-hidden />
      {item.short}
      {badge > 0 && " "}
      {badge > 0 && (
        <span aria-hidden className="absolute -top-1 left-1/2 ml-1.5 min-w-4 rounded-md bg-amber-400 px-1 text-center text-[10px] font-extrabold leading-4 text-emerald-950">{badge > 9 ? "9+" : badge}</span>
      )}
    </Link>
  );
}
