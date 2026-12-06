"use client";

import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast, Toaster } from "sonner";
import { AuthProvider, useAuth } from "@/lib/auth";
import { HOUSEHOLD_KEY, readPendingInvite, savePendingInvite, useHousehold } from "@/lib/household";
import { ITEMS_KEY, PURCHASES_KEY } from "@/lib/inventory";
import { forgetCachedItems, startSync } from "@/lib/offline";
import { RECIPES_KEY } from "@/lib/recipes";
import { SHOPPING_KEY } from "@/lib/shopping";
import { supabase } from "@/lib/supabase";
import { AppShell } from "./app-shell";
import { AutoShoppingList } from "./auto-shopping-list";
import { CaptureProvider } from "./capture";
import { CommandBarProvider } from "./command-bar";
import { ItemDialogProvider } from "./item-dialog";
import { LoginScreen } from "./login-screen";
import { Logo } from "./logo";
import { ReceiptQueueRunner } from "./receipt-queue-runner";
import { ServiceWorker } from "./service-worker";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } }),
  );

  // Remember an invite link opened while signed out, so it survives signing up.
  useEffect(() => {
    if (window.location.pathname !== "/join") return;
    const code = new URLSearchParams(window.location.search).get("code");
    if (code) savePendingInvite(code);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AuthGate>{children}</AuthGate>
      </AuthProvider>
      <Toaster position="top-center" richColors closeButton />
      <ServiceWorker />
    </QueryClientProvider>
  );
}

function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Splash />;
  if (!user) return <LoginScreen />;
  return <SignedIn uid={user.id}>{children}</SignedIn>;
}

function SignedIn({ uid, children }: { uid: string; children: ReactNode }) {
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const { data: household, isError } = useHousehold();
  // Start syncing once we know the household (or the database hasn't been upgraded yet).
  const ready = !!household || isError;

  // Background sync of changes made on this device (including while offline).
  useEffect(() => {
    if (!ready) return;
    return startSync(uid, {
      onSynced: () => {
        void qc.invalidateQueries({ queryKey: ITEMS_KEY });
        void qc.invalidateQueries({ queryKey: PURCHASES_KEY });
        void qc.invalidateQueries({ queryKey: SHOPPING_KEY });
        void qc.invalidateQueries({ queryKey: RECIPES_KEY });
      },
      onFailed: (message) => toast.error("One change couldn't be saved", { description: message }),
    });
  }, [uid, qc, ready]);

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
    }
    lastHousehold.current = householdId;
  }, [householdId, uid, qc]);

  // Live sync: a change by anyone in the household shows up everywhere within a second.
  useEffect(() => {
    const channel = supabase
      .channel("household-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "items" }, () =>
        qc.invalidateQueries({ queryKey: ITEMS_KEY }),
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "recipes" }, () =>
        qc.invalidateQueries({ queryKey: RECIPES_KEY }),
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "shopping_list" }, () =>
        qc.invalidateQueries({ queryKey: SHOPPING_KEY }),
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "household_members" }, () =>
        qc.invalidateQueries({ queryKey: HOUSEHOLD_KEY }),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [qc]);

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

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <Logo className="animate-pulse" />
    </div>
  );
}
