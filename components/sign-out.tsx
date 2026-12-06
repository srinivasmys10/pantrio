"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { clearLocal, readOps } from "@/lib/offline";
import { clearReceiptQueue, getQueue } from "@/lib/receipt-queue";

/** Signs out this device, warning first if anything hasn't synced yet. */
export function useSignOut() {
  const { user, signOut } = useAuth();
  const qc = useQueryClient();
  return useCallback(async () => {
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
  }, [user, signOut, qc]);
}
