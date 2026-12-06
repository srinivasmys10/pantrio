"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useQueryClient } from "@tanstack/react-query";
import { Boxes, ChefHat, ChevronRight, LogOut, PencilLine, Plus, ScanLine, ShoppingCart, UserPlus, Users, Wallet } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { memberName, useHousehold } from "@/lib/household";
import { clearLocal, readOps } from "@/lib/offline";
import { clearReceiptQueue, getQueue } from "@/lib/receipt-queue";
import { useShoppingList } from "@/lib/shopping";
import { cn } from "@/lib/utils";
import { Avatar } from "./avatar";
import { useItemDialog } from "./item-dialog";
import { Logo } from "./logo";
import { SyncStatus } from "./sync-status";
import { Button } from "./ui";

const NAV = [
  { href: "/", label: "Inventory", short: "Inventory", icon: Boxes },
  { href: "/scan", label: "Scan receipt", short: "Scan", icon: ScanLine },
  { href: "/shopping", label: "Shopping list", short: "Shopping", icon: ShoppingCart },
  { href: "/recipes", label: "Recipe ideas", short: "Recipes", icon: ChefHat },
  { href: "/spending", label: "Spending & prices", short: "Spending", icon: Wallet },
  { href: "/household", label: "Household", short: "Household", icon: Users },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { openItem } = useItemDialog();
  const { user, signOut } = useAuth();
  const { data: household } = useHousehold();
  const { data: list } = useShoppingList();
  const toBuy = list?.filter((e) => !e.checked).length ?? 0;
  const qc = useQueryClient();
  const members = household?.members ?? [];
  const [addMenu, setAddMenu] = useState(false);
  useEffect(() => setAddMenu(false), [pathname]);
  const tab = (href: string) => NAV.find((n) => n.href === href)!;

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

        {/* Household card: always visible after sign-in */}
        <Link
          href="/household"
          className={cn(
            "mt-5 flex items-center gap-3 rounded-2xl border p-3 transition hover:shadow-md",
            pathname === "/household"
              ? "border-emerald-500/60 bg-emerald-50/60 dark:bg-emerald-500/10"
              : "border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-900",
          )}
        >
          {members.length ? (
            <span className="flex -space-x-2">
              {members.slice(0, 3).map((m) => (
                <Avatar key={m.user_id} id={m.user_id} name={memberName(m)} className="size-8 text-xs ring-2 ring-white dark:ring-zinc-900" />
              ))}
            </span>
          ) : (
            <span className="grid size-8 place-items-center rounded-full bg-zinc-100 text-zinc-500 dark:bg-zinc-800">
              <Users className="size-4" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{household?.name ?? "Household"}</span>
            <span className="block truncate text-xs text-zinc-500">
              {members.length > 1 ? `${members.length} members · shared` : "Just you · invite someone"}
            </span>
          </span>
          {members.length > 1 ? <ChevronRight className="size-4 text-zinc-400" /> : <UserPlus className="size-4 text-emerald-600" />}
        </Link>

        <Button className="mt-4 w-full" onClick={() => openItem()}>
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
              <span className="flex-1">{label}</span>
              {href === "/shopping" && toBuy > 0 && (
                <span className="rounded-full bg-emerald-600 px-1.5 text-[11px] font-semibold tabular-nums text-white">{toBuy}</span>
              )}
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
          <Link
            href="/household"
            aria-label="Household"
            className={cn(
              "flex h-10 items-center gap-1.5 rounded-full px-2 transition hover:bg-zinc-100 dark:hover:bg-zinc-900",
              pathname === "/household" && "bg-emerald-50 dark:bg-emerald-500/10",
            )}
          >
            {members.length ? (
              <span className="flex -space-x-2">
                {members.slice(0, 3).map((m) => (
                  <Avatar key={m.user_id} id={m.user_id} name={memberName(m)} className="size-7 text-[11px] ring-2 ring-zinc-50 dark:ring-zinc-950" />
                ))}
              </span>
            ) : (
              <Users className="size-[18px] text-zinc-500" />
            )}
          </Link>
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

      {/* Mobile "+" menu: scan a receipt or add by hand */}
      <AnimatePresence>
        {addMenu && (
          <motion.div className="fixed inset-0 z-40 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-zinc-950/30 backdrop-blur-[2px]" onClick={() => setAddMenu(false)} />
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: "spring", damping: 28, stiffness: 380 }}
              className="absolute inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] mx-auto grid max-w-md grid-cols-2 gap-3"
            >
              <Link
                href="/scan"
                onClick={() => setAddMenu(false)}
                className="flex flex-col items-center gap-2 rounded-2xl bg-white p-5 text-sm font-semibold shadow-xl transition active:scale-95 dark:bg-zinc-900"
              >
                <span className="grid size-12 place-items-center rounded-2xl bg-emerald-600 text-white">
                  <ScanLine className="size-6" />
                </span>
                Scan receipt
              </Link>
              <button
                type="button"
                onClick={() => {
                  setAddMenu(false);
                  openItem();
                }}
                className="flex flex-col items-center gap-2 rounded-2xl bg-white p-5 text-sm font-semibold shadow-xl transition active:scale-95 dark:bg-zinc-900"
              >
                <span className="grid size-12 place-items-center rounded-2xl bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                  <PencilLine className="size-6" />
                </span>
                Add item
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile bottom tab bar: Inventory · Shopping · (+ scan / add) · Recipes · Spending (Household is in the header) */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200/70 bg-white/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden dark:border-zinc-800 dark:bg-zinc-950/85">
        <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center">
          <TabLink {...tab("/")} active={pathname === "/"} />
          <TabLink {...tab("/shopping")} active={pathname === "/shopping"} badge={toBuy} />
          <button
            type="button"
            onClick={() => setAddMenu((v) => !v)}
            aria-label={addMenu ? "Close" : "Scan receipt or add item"}
            aria-expanded={addMenu}
            className="relative z-50 flex justify-center"
          >
            <span className="grid size-12 place-items-center rounded-2xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/30 transition active:scale-95">
              <Plus className={cn("size-6 transition-transform", addMenu && "rotate-45")} />
            </span>
          </button>
          <TabLink {...tab("/recipes")} active={pathname === "/recipes"} />
          <TabLink {...tab("/spending")} active={pathname === "/spending"} />
        </div>
      </nav>
    </div>
  );
}

function TabLink({
  href,
  short,
  icon: Icon,
  active,
  badge = 0,
}: { href: string; short: string; icon: (typeof NAV)[number]["icon"]; active: boolean; badge?: number }) {
  return (
    <Link
      href={href}
      className={cn(
        "relative flex flex-col items-center gap-1 text-[11px] font-medium transition",
        active ? "text-emerald-600 dark:text-emerald-400" : "text-zinc-500",
      )}
    >
      <Icon className="size-6" strokeWidth={active ? 2.25 : 1.75} />
      {short}
      {badge > 0 && (
        <span className="absolute -top-1 left-1/2 ml-1.5 min-w-4 rounded-full bg-emerald-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
          {badge > 9 ? "9+" : badge}
        </span>
      )}
    </Link>
  );
}
