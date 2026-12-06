"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type AppUser = { id: string; email: string | null };
type AuthState = { user: AppUser | null; loading: boolean; signOut: () => Promise<void> };

const AuthContext = createContext<AuthState>({ user: null, loading: true, signOut: async () => {} });
const LAST_USER_KEY = "pantrypal:last-user";

const fromSession = (s: Session): AppUser => ({ id: s.user.id, email: s.user.email ?? null });

function rememberUser(u: AppUser | null) {
  try {
    if (u) localStorage.setItem(LAST_USER_KEY, JSON.stringify(u));
    else localStorage.removeItem(LAST_USER_KEY);
  } catch {}
}

function lastUser(): AppUser | null {
  try {
    const raw = localStorage.getItem(LAST_USER_KEY);
    return raw ? (JSON.parse(raw) as AppUser) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;

    supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return;
      if (data.session) {
        const u = fromSession(data.session);
        rememberUser(u);
        setUser(u);
      } else {
        // Offline (or bad signal) with an expired login token: keep working from local data.
        // The token is refreshed automatically once the connection is back.
        setUser(error || !navigator.onLine ? lastUser() : null);
      }
      setLoading(false);
    });

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (session) {
        const u = fromSession(session);
        rememberUser(u);
        setUser((prev) => (prev?.id === u.id && prev.email === u.email ? prev : u));
      } else if (event === "SIGNED_OUT") {
        rememberUser(null);
        setUser(null);
      }
    });

    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const signOut = useCallback(async () => {
    // "local" signs out this device only, so your laptop stays signed in when you sign out on your phone.
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) {
      // Offline with an expired token, supabase-js can't sign out on its own; clear its stored session directly.
      Object.keys(localStorage)
        .filter((k) => k.startsWith("sb-") && k.endsWith("-auth-token"))
        .forEach((k) => localStorage.removeItem(k));
    }
    rememberUser(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, loading, signOut }), [user, loading, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
