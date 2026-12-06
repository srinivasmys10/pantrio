"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Boxes, LogOut, Plus, ScanLine, ShoppingCart } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { clearLocal, readOps } from "@/lib/offline";
import { clearReceiptQueue, getQueue } from "@/lib/receipt-queue";
import { cn } from "@/lib/utils";
import { useItemDialog } from "./item-dialog";
import { Logo } from "./logo";
import { SyncStatus } from "./sync-status";
import { Button } from "./ui";

const NAV = [
  { href: "/", label: "Inventory", short: "Inventory", icon: Boxes },
  { href: "/scan", label: "Scan receipt", short: "Scan", icon: ScanLine },
  { href: "/shopping", label: "Shopping list", short: "Shopping", icon: ShoppingCart },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { openItem } = useItemDialog();
  const { user, signOut } = useAuth();
  const qc = useQueryClient();

  async function handleSignOut() {
    if (!user) return;
    const pending = readOps(user.id).length;
    const receipts = getQueue().filter((r) => r.status !== "failed").length;
    const unsaved = [
      pending && `${pending} change${pending === 1 ? "" : "s"}`,
      receipts && `${receipts} saved receipt${receipts === 1 ? "" : "s"}`,
    ].filter(Boolean);
    if (unsaved.length && !window.confirm(`${unsaved.join(" and ")} will be lost if you sign out. Sign out anyway?`)) return;
    clearLocal(user.id);
    await clearReceiptQueue(user.id);
    qc.clear();
    await signOut();
  }

  return (
    <div className="min-h-dvh md:pl-64">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-zinc-200/70 bg-white/70 p-4 backdrop-blur-xl md:flex dark:border-zinc-800 dark:bg-zinc-950/70">
        <Logo className="px-2 py-1" />
        <Button className="mt-6 w-full" onClick={() => openItem()}>
          <Plus className="size-4" /> Add item
        </Button>
        <nav className="mt-4 space-y-1">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                pathname === href
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900",
              )}
            >
              <Icon className="size-[18px]" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto border-t border-zinc-200/70 pt-4 dark:border-zinc-800">
          <SyncStatus className="mb-3 w-full justify-center" />
          <p className="truncate px-3 text-xs text-zinc-500">{user?.email}</p>
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-2 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-600 transition hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
          >
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      </aside>

      {/* Mobile header */}
      <header className="flex h-14 items-center justify-between px-4 md:hidden">
        <Logo />
        <div className="flex items-center gap-1">
          <SyncStatus />
          <button
            type="button"
            aria-label="Sign out"
            onClick={handleSignOut}
            className="grid size-10 place-items-center rounded-full text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <LogOut className="size-[18px]" />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-32 md:px-8 md:pb-12 md:pt-8">{children}</main>

      {/* Mobile bottom tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/70 bg-white/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden dark:border-zinc-800 dark:bg-zinc-950/85">
        <div className="mx-auto grid h-16 max-w-md grid-cols-4 items-center">
          {NAV.slice(0, 2).map((n) => (
            <TabLink key={n.href} {...n} active={pathname === n.href} />
          ))}
          <button
            type="button"
            onClick={() => openItem()}
            aria-label="Add item"
            className="flex justify-center"
          >
            <span className="grid size-12 place-items-center rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/30 transition active:scale-95">
              <Plus className="size-6" />
            </span>
          </button>
          <TabLink {...NAV[2]} active={pathname === NAV[2].href} />
        </div>
      </nav>
    </div>
  );
}

function TabLink({ href, short, icon: Icon, active }: (typeof NAV)[number] & { active: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "flex flex-col items-center gap-1 text-[11px] font-medium transition",
        active ? "text-emerald-600 dark:text-emerald-400" : "text-zinc-500",
      )}
    >
      <Icon className="size-6" strokeWidth={active ? 2.25 : 1.75} />
      {short}
    </Link>
  );
}
