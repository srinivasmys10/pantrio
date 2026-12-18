"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, LoaderCircle, Users, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { readPendingInvite } from "@/lib/household";
import { useOnline } from "@/lib/offline";
import { supabase } from "@/lib/supabase";
import { Button, Input, Label } from "./ui";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme-switch";

export function LoginScreen() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [invited, setInvited] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const online = useOnline();

  // Opened from an invite link: most invitees are new, so start on "Create account".
  useEffect(() => {
    const fromLink = window.location.pathname === "/join" && new URLSearchParams(window.location.search).has("code");
    if (fromLink || readPendingInvite()) {
      setInvited(true);
      setMode("signup");
    }
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { data, error } =
      mode === "signin"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({
            email,
            password,
            options: name.trim() ? { data: { name: name.trim() } } : undefined,
          });
    setBusy(false);
    if (error) return void toast.error(error.message);
    if (mode === "signup" && !data.session) {
      toast.success("Check your inbox to confirm your email, then sign in.", {
        description: invited ? "Open the confirmation link on this device and your invite will be waiting." : undefined,
      });
      setMode("signin");
    }
  }

  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4">
      <ThemeToggle className="absolute right-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-10" />
      <div className="pointer-events-none absolute -top-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-emerald-400/20 blur-3xl" />
      <div className="relative w-full max-w-sm">
        <Logo className="justify-center" />
        <h1 className="mt-8 text-center text-2xl font-semibold tracking-tight">
          {mode === "signin" ? "Welcome back" : invited ? "Join the household" : "Create your pantry"}
        </h1>
        <p className="mt-2 text-center text-sm text-zinc-600 dark:text-zinc-400">
          Know what&apos;s in your kitchen, even from the store aisle.
        </p>

        {invited && (
          <p className="mt-6 flex items-start gap-2 rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200">
            <Users className="mt-0.5 size-4 shrink-0" />
            You&apos;ve been invited to share a kitchen. Create an account (or sign in) to see the invite.
          </p>
        )}

        {!online && (
          <p className="mt-6 flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <WifiOff className="mt-0.5 size-4 shrink-0" />
            Signing in needs internet. Once you&apos;re signed in, Pantrio keeps working offline.
          </p>
        )}

        <form
          onSubmit={submit}
          className="mt-8 space-y-4 rounded-3xl border border-zinc-200/80 bg-white/80 p-6 shadow-xl shadow-zinc-900/5 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/80"
        >
          {mode === "signup" && (
            <div>
              <Label htmlFor="name">Your name</Label>
              <Input id="name" autoComplete="given-name" placeholder="Shown to your household" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          )}
          <div>
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" inputMode="email" autoCapitalize="none" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                minLength={6}
                required
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-12"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-pressed={showPassword}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                {showPassword ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
              </button>
            </div>
          </div>
          <Button type="submit" size="lg" className="w-full" disabled={busy || !online} aria-busy={busy}>
            {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
            {mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-zinc-600 dark:text-zinc-400">
          {mode === "signin" ? "New here?" : "Already have an account?"}{" "}
          <button
            type="button"
            className="font-medium text-emerald-600 hover:underline dark:text-emerald-400"
            onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
          >
            {mode === "signin" ? "Create an account" : "Sign in"}
          </button>
        </p>
      </div>
    </main>
  );
}
