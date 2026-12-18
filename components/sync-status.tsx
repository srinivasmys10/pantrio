"use client";

import { CloudOff, CloudUpload, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { requestSync, useOnline, usePendingCount, useSyncState } from "@/lib/offline";
import { kickReceiptQueue, useReceiptQueue } from "@/lib/receipt-queue";
import { cn } from "@/lib/utils";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Stays hidden when everything is synced; only appears when there is something worth knowing. */
export function SyncStatus({ className }: { className?: string }) {
  const online = useOnline();
  const uid = useAuth().user?.id;
  const pending = usePendingCount(uid);
  const { syncing } = useSyncState();
  const queue = useReceiptQueue();
  const receipts = queue.filter((r) => r.status === "waiting" || r.status === "scanning").length;
  const scanning = queue.some((r) => r.status === "scanning");

  if (online && pending === 0 && receipts === 0) return null;

  const waiting = [pending && plural(pending, "change"), receipts && plural(receipts, "receipt")].filter(Boolean).join(", ");

  const view = !online
    ? {
        icon: CloudOff,
        text: waiting ? `Offline · ${waiting}` : "Offline",
        hint: "You can keep using Pantrio. Changes and receipt photos are saved on this device and sync when you're back online.",
        tone: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
      }
    : syncing || scanning
      ? {
          icon: RefreshCw,
          text: syncing ? `Syncing ${plural(pending, "change")}…` : "Scanning receipt…",
          hint: "Working in the background",
          tone: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
        }
      : {
          icon: CloudUpload,
          text: `${waiting} waiting`,
          hint: "Tap to retry now",
          tone: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
        };
  const Icon = view.icon;
  const busy = syncing || scanning;

  return (
    <button
      type="button"
      title={view.hint}
      aria-live="polite"
      aria-label={`${view.text}. ${view.hint}`}
      disabled={!online || busy}
      onClick={() => {
        requestSync();
        kickReceiptQueue();
      }}
      className={cn(
        "inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition disabled:cursor-default",
        view.tone,
        className,
      )}
    >
      <Icon className={cn("size-3.5 shrink-0", busy && "animate-spin")} aria-hidden />
      <span className="truncate">{view.text}</span>
    </button>
  );
}
