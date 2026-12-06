"use client";

import { useState, type FormEvent } from "react";
import { LoaderCircle, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { useOnline } from "@/lib/offline";
import { supabase } from "@/lib/supabase";
import { Button, Input, Label } from "./ui";
import { Logo } from "./logo";

export function LoginScreen() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const online = useOnline();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { data, error } =
      mode === "signin"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (error) return void toast.error(error.message);
    if (mode === "signup" && !data.session) {
      toast.success("Check your inbox to confirm your email, then sign in.");
      setMode("signin");
    }
  }

  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden px-4">
      <div className="pointer-events-none absolute -top-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-emerald-400/20 blur-3xl" />
      <div className="relative w-full max-w-sm">
        <Logo className="justify-center" />
        <h1 className="mt-8 text-center text-2xl font-semibold tracking-tight">
          {mode === "signin" ? "Welcome back" : "Create your pantry"}
        </h1>
        <p className="mt-2 text-center text-sm text-zinc-500">
          Know what&apos;s in your kitchen, even from the store aisle.
        </p>

        {!online && (
          <p className="mt-6 flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <WifiOff className="mt-0.5 size-4 shrink-0" />
            Signing in needs internet. Once you&apos;re signed in, PantryPal keeps working offline.
          </p>
        )}

        <form
          onSubmit={submit}
          className="mt-8 space-y-4 rounded-3xl border border-zinc-200/80 bg-white/80 p-6 shadow-xl shadow-zinc-900/5 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/80"
        >
          <div>
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              minLength={6}
              required
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button type="submit" size="lg" className="w-full" disabled={busy || !online}>
            {busy && <LoaderCircle className="size-4 animate-spin" />}
            {mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-zinc-500">
          {mode === "signin" ? "New here?" : "Already have an account?"}{" "}
          <button
            type="button"
            className="font-medium text-emerald-600 hover:underline"
            onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
          >
            {mode === "signin" ? "Create an account" : "Sign in"}
          </button>
        </p>
      </div>
    </div>
  );
}
