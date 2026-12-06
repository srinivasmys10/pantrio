"use client";

import Link from "next/link";
import { ChevronRight, CloudOff, LoaderCircle, Receipt, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useOnline } from "@/lib/offline";
import {
  removeQueuedReceipt,
  retryQueuedReceipt,
  useReceiptQueue,
  type QueuedReceipt,
} from "@/lib/receipt-queue";
import { cn } from "@/lib/utils";
import { Badge, Button } from "./ui";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Every saved receipt and where it's up to. Shown on the Scan screen. */
export function ReceiptQueueList({ onReview }: { onReview: (id: string) => void }) {
  const queue = useReceiptQueue();
  if (!queue.length) return null;

  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
        Saved receipts <span className="font-normal text-zinc-400">{queue.length}</span>
      </h2>
      <ul className="mt-3 space-y-2">
        {queue.map((r) => (
          <QueueRow key={r.id} r={r} onReview={onReview} />
        ))}
      </ul>
    </section>
  );
}

function QueueRow({ r, onReview }: { r: QueuedReceipt; onReview: (id: string) => void }) {
  const online = useOnline();
  const count = r.rows?.length ?? 0;
  const title = r.meta?.store ?? "Receipt";

  return (
    <li className="flex items-center gap-3 rounded-2xl border border-zinc-200/80 bg-white p-2.5 pr-3 dark:border-zinc-800 dark:bg-zinc-900">
      {r.thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={r.thumb} alt="" className="h-14 w-11 shrink-0 rounded-lg border border-zinc-200 object-cover dark:border-zinc-700" />
      ) : (
        <span className="grid h-14 w-11 shrink-0 place-items-center rounded-lg bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
          <Receipt className="size-5" />
        </span>
      )}

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="text-xs text-zinc-500">{when(r.created_at)}</p>
        <div className="mt-1">
          {r.status === "ready" && <Badge tone="emerald">{count} item{count === 1 ? "" : "s"} ready to review</Badge>}
          {r.status === "scanning" && (
            <Badge className="gap-1 bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">
              <LoaderCircle className="size-3 animate-spin" /> Scanning…
            </Badge>
          )}
          {r.status === "waiting" &&
            (online ? (
              <Badge tone="amber">{r.error ? `Retrying soon · ${r.error}` : "Waiting to scan"}</Badge>
            ) : (
              <Badge tone="amber" className="gap-1">
                <CloudOff className="size-3" /> Waiting for signal
              </Badge>
            ))}
          {r.status === "failed" && <Badge tone="red">{r.error ?? "Couldn't read it"}</Badge>}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {r.status === "ready" && (
          <Button size="sm" onClick={() => onReview(r.id)}>
            Review
          </Button>
        )}
        {r.status === "failed" && (
          <Button size="sm" variant="secondary" disabled={!online} onClick={() => void retryQueuedReceipt(r.id)}>
            <RotateCcw className="size-4" /> Retry
          </Button>
        )}
        <button
          type="button"
          aria-label="Delete saved receipt"
          disabled={r.status === "scanning"}
          onClick={() => {
            void removeQueuedReceipt(r.id);
            toast("Saved receipt deleted");
          }}
          className="grid size-9 place-items-center rounded-full text-zinc-400 transition hover:bg-zinc-100 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-zinc-800"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
    </li>
  );
}

/** Banner on the Inventory screen when scanned receipts are waiting for your review. */
export function ReadyReceiptsBanner({ className }: { className?: string }) {
  const ready = useReceiptQueue().filter((r) => r.status === "ready");
  if (!ready.length) return null;
  const items = ready.reduce((n, r) => n + (r.rows?.length ?? 0), 0);

  return (
    <Link
      href={`/scan?review=${ready[ready.length - 1].id}`} // oldest first
      className={cn(
        "flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 transition hover:shadow-md dark:border-emerald-500/20 dark:bg-emerald-500/10",
        className,
      )}
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white">
        <Receipt className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-emerald-900 dark:text-emerald-200">
          {ready.length === 1 ? "1 receipt" : `${ready.length} receipts`} ready to review
        </span>
        <span className="block text-sm text-emerald-900/70 dark:text-emerald-200/70">
          {items} item{items === 1 ? "" : "s"} found. Check them and add to your kitchen.
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-emerald-700 dark:text-emerald-300" />
    </Link>
  );
}
