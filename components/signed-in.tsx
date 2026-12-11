"use client";

import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { toast } from "sonner";
import { coalesceByKey } from "@/lib/coalesce";
import { preloadWhenIdle } from "@/lib/idle";
import { moveOldCaches } from "@/lib/kv";
import { parseDeleted } from "@/lib/live";
import { HOUSEHOLD_KEY, readPendingInvite, useHousehold } from "@/lib/household";
import { ITEMS_KEY, PURCHASES_KEY } from "@/lib/inventory";
import { PLAN_KEY } from "@/lib/meal-plan";
import { forgetCachedItems, startSync, type Op } from "@/lib/offline";
import { RECIPES_KEY } from "@/lib/recipes";
import { SHOPPING_KEY } from "@/lib/shopping";
import { unfreezeIfIdle } from "@/lib/scroll-lock";
import { supabase } from "@/lib/supabase";
import { AppShell } from "./app-shell";
import { AutoShoppingList } from "./auto-shopping-list";
import { CaptureProvider } from "./capture";
import { CommandBarProvider } from "./command-bar";
import { ItemDialogProvider } from "./item-dialog";
import { ReceiptQueueRunner } from "./receipt-queue-runner";

/** Tables whose changes show up live, and the list each one feeds. */
const LIVE_TABLES = [
  ["items", ITEMS_KEY],
  ["recipes", RECIPES_KEY],
  ["shopping_list", SHOPPING_KEY],
  ["meal_plan", PLAN_KEY],
] as const satisfies readonly (readonly [string, QueryKey])[];

/** What each kind of synced change can alter on screen, so a sync only reloads those lists. */
const AFFECTS: Record<Op["kind"], QueryKey[]> = {
  insert: [ITEMS_KEY],
  update: [ITEMS_KEY],
  delta: [ITEMS_KEY],
  set_qty: [ITEMS_KEY],
  delete: [ITEMS_KEY, PURCHASES_KEY, SHOPPING_KEY], // history and list entries lose their link to the item
  purchase: [PURCHASES_KEY, ITEMS_KEY], // the database learns usage_days from purchase history
  list_insert: [SHOPPING_KEY],
  list_update: [SHOPPING_KEY],
  list_delete: [SHOPPING_KEY],
  recipe_cooked: [RECIPES_KEY],
  plan_insert: [PLAN_KEY],
  plan_update: [PLAN_KEY],
  plan_delete: [PLAN_KEY],
};

/**
 * Everything that only exists once someone is signed in. Loaded as its own chunk (see providers.tsx)
 * so the login screen doesn't download the whole app.
 */
export default function SignedIn({ uid, children }: { uid: string; children: ReactNode }) {
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();

  // Safety net: after moving to another page, the page can always scroll unless a sheet is open.
  useEffect(() => {
    const id = setTimeout(unfreezeIfIdle, 300);
    return () => clearTimeout(id);
  }, [pathname]);
  // Once, when the browser is idle: move big caches an older version kept in localStorage to IndexedDB.
  useEffect(() => preloadWhenIdle(moveOldCaches), []);

  const { data: household, isError } = useHousehold();
  // Start syncing once we know the household (or the database hasn't been upgraded yet).
  const ready = !!household || isError;

  // Background sync of changes made on this device (including while offline).
  useEffect(() => {
    if (!ready) return;
    return startSync(uid, {
      onSynced: (kinds) => {
        // Only what these changes can have altered (a +1 tap used to reload all five lists, including
        // 24 months of purchases when the Spending page was open).
        const keys = new Map<string, QueryKey>();
        kinds.forEach((k) => AFFECTS[k]?.forEach((key) => keys.set(JSON.stringify(key), key)));
        keys.forEach((queryKey) => void qc.invalidateQueries({ queryKey }));
      },
      onFailed: (message, count) =>
        toast.error(count === 1 ? "One change couldn't be saved" : `${count} changes couldn't be saved`, {
          description: message ? `${message}. Kept in Settings so you can retry or discard.` : "Kept in Settings so you can retry or discard.",
          action: { label: "Review", onClick: () => router.push("/settings#failed") },
        }),
    });
  }, [uid, qc, ready, router]);

  // Household changed somewhere else (removed by the owner, joined on another device): reload everything.
  const householdId = household?.id;
  const lastHousehold = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!householdId) return;
    if (lastHousehold.current && lastHousehold.current !== householdId) {
      forgetCachedItems(uid);
      void qc.invalidateQueries({ queryKey: ITEMS_KEY });
      void qc.invalidateQueries({ queryKey: PURCHASES_KEY });
      void qc.invalidateQueries({ queryKey: SHOPPING_KEY });
      void qc.invalidateQueries({ queryKey: RECIPES_KEY });
      void qc.invalidateQueries({ queryKey: PLAN_KEY });
    }
    lastHousehold.current = householdId;
  }, [householdId, uid, qc]);

  // Live sync: a change by anyone in the household shows up everywhere within a second.
  // Inserts and updates come from postgres_changes, filtered to this household. Deletes can't be filtered
  // there (every device used to receive every household's deletes), so the database announces them on
  // the private topic household:<id> instead, which only members can join (supabase/schema.sql).
  // A delete reloads a list only when this device is showing one of the deleted rows.
  useEffect(() => {
    const filter = householdId ? `household_id=eq.${householdId}` : undefined;
    // A receipt with 40 lines produces ~40 events a moment apart. Refetch once the burst settles instead of 40 times.
    const keys = new Map<string, QueryKey>();
    const refetch = coalesceByKey<string>((k) => void qc.invalidateQueries({ queryKey: keys.get(k) }));
    const reload = (key: QueryKey) => {
      const k = JSON.stringify(key);
      keys.set(k, key);
      refetch(k);
    };
    const showing = (key: QueryKey, ids: string[] | null) => {
      if (!ids) return true; // a big delete: reload
      const wanted = new Set(ids);
      // Every list under this key (the menu has one per week)
      const lists = qc.getQueriesData<{ id: string }[]>({ queryKey: key }).map(([, rows]) => rows);
      return !lists.length || lists.some((rows) => !rows || rows.some((r) => wanted.has(r.id)));
    };

    const channel = supabase.channel(`household-sync:${householdId ?? "pending"}`);
    for (const [table, key] of LIVE_TABLES) {
      channel
        .on("postgres_changes", { event: "INSERT", schema: "public", table, filter }, () => reload(key))
        .on("postgres_changes", { event: "UPDATE", schema: "public", table, filter }, () => reload(key));
    }
    channel
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "household_members", filter }, () => reload(HOUSEHOLD_KEY))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "household_members", filter }, () => reload(HOUSEHOLD_KEY))
      .subscribe();

    // Private channel: Supabase checks membership when joining, using the signed-in token.
    let alive = true;
    const deletes = householdId ? supabase.channel(`household:${householdId}`, { config: { private: true } }) : null;
    deletes?.on("broadcast", { event: "deleted" }, (message) => {
      const d = parseDeleted(message);
      if (!d) return;
      if (d.table === "household_members") return reload(HOUSEHOLD_KEY); // someone left or was removed (maybe you)
      const key = LIVE_TABLES.find(([t]) => t === d.table)?.[1];
      if (key && showing(key, d.ids)) reload(key);
    });
    if (deletes) {
      void supabase.auth
        .getSession()
        .then(({ data }) => supabase.realtime.setAuth(data.session?.access_token ?? null))
        .catch(() => {})
        .finally(() => {
          if (alive) deletes.subscribe();
        });
    }

    return () => {
      alive = false;
      refetch.cancel();
      void supabase.removeChannel(channel);
      if (deletes) void supabase.removeChannel(deletes);
    };
  }, [qc, householdId]);

  // Signed up from an invite link: continue to the invite.
  useEffect(() => {
    if (pathname === "/join") return;
    const code = readPendingInvite();
    if (code) router.replace(`/join?code=${code}`);
  }, [pathname, router]);

  return (
    <ItemDialogProvider>
      <ReceiptQueueRunner uid={uid} />
      <AutoShoppingList />
      <CaptureProvider>
        <CommandBarProvider>
          <AppShell>{children}</AppShell>
        </CommandBarProvider>
      </CaptureProvider>
    </ItemDialogProvider>
  );
}
