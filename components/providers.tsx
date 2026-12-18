"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LazyMotion, MotionConfig } from "framer-motion";
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { Toaster } from "sonner";
import { AuthProvider, useAuth } from "@/lib/auth";
import { savePendingInvite } from "@/lib/household";
import { applyTheme, useTheme } from "@/lib/theme";
import { LoginScreen } from "./login-screen";
import { Logo } from "./logo";
import { ServiceWorker } from "./service-worker";

// The signed-in app (shell, sheets, sync, pages' shared UI) is its own chunk: someone who is only
// looking at the login screen doesn't download it. See ./signed-in.
const loadSignedIn = () => import("./signed-in");
const SignedIn = dynamic(loadSignedIn, { ssr: false, loading: () => <Splash /> });

// Animation engine for the `m` components, fetched after first paint instead of with the main bundle.
const loadMotion = () => import("./motion-features").then((mod) => mod.default);

// Someone who was signed in last time will almost certainly need the app: start fetching it now, in
// parallel with the session check, rather than after it.
if (typeof window !== "undefined") {
  try {
    if (Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k) || k === "pantrio:last-user")) void loadSignedIn();
  } catch {}
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } }),
  );
  const { resolved: theme } = useTheme();
  useEffect(() => applyTheme(), []); // status bar colour etc. once the app has loaded

  // Remember an invite link opened while signed out, so it survives signing up.
  useEffect(() => {
    if (window.location.pathname !== "/join") return;
    const code = new URLSearchParams(window.location.search).get("code");
    if (code) savePendingInvite(code);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* reducedMotion="user": swipe/drag feedback and sheet animations are toned down when the
          device asks for less motion (a CSS media query can't reach framer-motion's JS animations). */}
      <MotionConfig reducedMotion="user">
        <LazyMotion features={loadMotion}>
          <AuthProvider>
            <AuthGate>{children}</AuthGate>
          </AuthProvider>
        </LazyMotion>
      </MotionConfig>
      <Toaster position="top-center" richColors closeButton theme={theme} />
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

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <Logo className="animate-pulse" />
    </div>
  );
}
