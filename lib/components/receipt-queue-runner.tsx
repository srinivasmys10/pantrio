"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { startReceiptQueue } from "@/lib/receipt-queue";

/** Scans queued receipt photos in the background and lets you know when they're ready. */
export function ReceiptQueueRunner({ uid }: { uid: string }) {
  const router = useRouter();

  useEffect(
    () =>
      startReceiptQueue(uid, {
        onReady: (r) => {
          const n = r.rows?.length ?? 0;
          toast.success("Receipt scanned", {
            description: `${n} item${n === 1 ? "" : "s"} ready to review`,
            duration: 10_000,
            action: { label: "Review", onClick: () => router.push(`/scan?review=${r.id}`) },
          });
        },
        onFailed: (r) =>
          toast.error("Couldn't read a saved receipt", {
            description: r.error ?? undefined,
            action: { label: "View", onClick: () => router.push("/scan") },
          }),
      }),
    [uid, router],
  );

  return null;
}
