"use client";

import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { toast, Toaster } from "sonner";
import { AuthProvider, useAuth } from "@/lib/auth";
import { ITEMS_KEY, PURCHASES_KEY } from "@/lib/inventory";
import { startSync } from "@/lib/offline";
import { supabase } from "@/lib/supabase";
import { AppShell } from "./app-shell";
import { ItemDialogProvider } from "./item-dialog";
import { LoginScreen } from "./login-screen";
import { ReceiptQueueRunner } from "./receipt-queue-runner";
import { Logo } from "./logo";
import { ServiceWorker } from "./service-worker";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } }),
  );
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

  // Background sync of changes made on this device (including while offline).
  useEffect(
    () =>
      startSync(uid, {
        onSynced: () => {
          void qc.invalidateQueries({ queryKey: ITEMS_KEY });
          void qc.invalidateQueries({ queryKey: PURCHASES_KEY });
        },
        onFailed: (message) => toast.error("One change couldn't be saved", { description: message }),
      }),
    [uid, qc],
  );

  // Live sync: a change on your laptop shows up on your phone within a second.
  useEffect(() => {
    const channel = supabase
      .channel("items-sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "items" }, () =>
        qc.invalidateQueries({ queryKey: ITEMS_KEY }),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [qc]);

  return (
    <ItemDialogProvider>
      <ReceiptQueueRunner uid={uid} />
      <AppShell>{children}</AppShell>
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
