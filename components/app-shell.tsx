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
    <div className="min-h-dvh md:pl-64">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      {/* Laptop sidebar */}
      <aside aria-label="Sidebar" className="no-scrollbar fixed inset-y-0 left-0 z-30 hidden w-64 flex-col overflow-y-auto border-r border-zinc-200/70 bg-white p-4 md:flex dark:border-zinc-800 dark:bg-zinc-950">
        <Link href="/" aria-label="Pantrio home" className="rounded-xl">
          <Logo className="px-2 py-1" />
        </Link>
        <Button className="mt-6 w-full justify-start" onClick={() => openCapture()} aria-label="Add: receipt, barcode, voice or type">
          <Plus className="size-4" /> Add{" "}
          <span className="ml-auto text-[11px] font-semibold text-emerald-50">receipt · barcode · voice</span>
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
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition",
                  active ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900",
                )}
              >
                <Icon className="size-[18px]" aria-hidden />
                <span className="flex-1">{n.label}</span>
                {n.href === "/shopping" && toBuy > 0 && <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold tabular-nums text-white" aria-label={`${toBuy} to buy`}>{toBuy}</span>}
                {n.href === "/settings" && members.length > 1 && (
                  <span className="flex -space-x-1.5" aria-hidden>
                    {members.slice(0, 3).map((m) => (
                      <Avatar key={m.user_id} id={m.user_id} name={memberName(m)} className="size-5 text-[9px] ring-2 ring-white dark:ring-zinc-950" />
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
          className="mt-4 flex items-center gap-2 rounded-xl border border-zinc-200 px-3 py-2.5 text-left text-sm font-semibold text-zinc-500 transition hover:border-zinc-300 dark:border-zinc-800"
        >
          <Search className="size-4" aria-hidden />
          <span className="flex-1">Ask or do anything</span>
          <kbd className="rounded-md border border-zinc-200 px-1.5 text-[11px] dark:border-zinc-700">⌘K</kbd>
        </button>
        <div className="mt-auto border-t border-zinc-200/70 pt-4 dark:border-zinc-800">
          <SyncStatus className="mb-3 w-full justify-center" />
          {household && <p className="truncate px-3 text-xs font-semibold text-zinc-600 dark:text-zinc-300">{household.name}</p>}
          <p className="truncate px-3 text-xs text-zinc-500">{user?.email}</p>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-2 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
          >
            <LogOut className="size-4" aria-hidden /> Sign out
          </button>
        </div>
      </aside>

      {/* Phone header */}
      <header className="flex h-14 items-center justify-between gap-2 px-4 pt-[env(safe-area-inset-top)] md:hidden">
        <Link href="/" aria-label="Pantrio home" className="shrink-0 rounded-xl">
          {/* Icon only on small phones, so the header buttons fit */}
          <Logo textClassName="max-[379px]:hidden" />
        </Link>
        <div className="flex min-w-0 items-center gap-0.5 [&>*:not(:first-child)]:shrink-0">
          <SyncStatus />
          <button type="button" aria-label="Search or tell Pantrio" onClick={() => openCommand()} className="grid size-11 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900">
            <Search className="size-5" aria-hidden />
          </button>
          <Link href="/spending" aria-label="Spending and prices" aria-current={pathname === "/spending" ? "page" : undefined} className={cn("grid size-11 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900", pathname === "/spending" && "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10")}>
            <Wallet className="size-5" aria-hidden />
          </Link>
          <Link
            href="/settings"
            aria-label="Settings"
            aria-current={pathname === "/settings" ? "page" : undefined}
            className={cn("grid size-11 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900", pathname === "/settings" && "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10")}
          >
            <Settings className="size-5" aria-hidden />
          </Link>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl scroll-mt-24 px-4 pb-32 outline-none md:px-8 md:pb-12 md:pt-8 xl:max-w-6xl">{children}</main>

      {/* Phone tab bar: Today · Kitchen · (+) · List · Recipes */}
      {/* No blur: a blurred bar over moving content is repainted on every scroll frame, which makes phones stutter */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/70 bg-white/[0.97] pb-[env(safe-area-inset-bottom)] md:hidden dark:border-zinc-800 dark:bg-zinc-950/[0.97]">
        <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center">
          <TabLink item={byHref("/")} pathname={pathname} />
          <TabLink item={byHref("/kitchen")} pathname={pathname} />
          <button type="button" onClick={() => openCapture()} aria-label="Add: receipt, barcode, voice or type" className="flex justify-center rounded-2xl">
            <span className="-mt-7 grid size-14 place-items-center rounded-[20px] bg-emerald-600 text-white shadow-lg shadow-emerald-700/35 transition active:scale-95">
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
      className={cn("relative flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-bold transition", active ? "text-emerald-700 dark:text-emerald-400" : "text-zinc-500")}
    >
      <Icon className="size-6" strokeWidth={active ? 2.3 : 1.8} aria-hidden />
      {item.short}
      {badge > 0 && " "}
      {badge > 0 && (
        <span aria-hidden className="absolute -top-1 left-1/2 ml-1.5 min-w-4 rounded-full bg-amber-500 px-1 text-center text-[10px] font-bold leading-4 text-white">{badge > 9 ? "9+" : badge}</span>
      )}
    </Link>
  );
}
