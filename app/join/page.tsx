"use client";

import { Suspense, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CloudOff, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button, Card, Input } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import {
  cleanUpPhotos,
  clearPendingInvite,
  formatCode,
  joinHousehold,
  normalizeCode,
  previewInvite,
  readPendingInvite,
  useHousehold,
  useResetAfterSwitch,
  type InvitePreview,
} from "@/lib/household";
import { useItems } from "@/lib/inventory";
import { readOps, syncNow, useOnline } from "@/lib/offline";
import { cn } from "@/lib/utils";

export default function JoinPage() {
  return (
    <Suspense fallback={null}>
      <JoinScreen />
    </Suspense>
  );
}

function JoinScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const online = useOnline();
  const { data: hh } = useHousehold();
  const { data: items = [] } = useItems();
  const resetAfterSwitch = useResetAfterSwitch();

  const [code, setCode] = useState(() => normalizeCode(params.get("code") ?? readPendingInvite() ?? ""));
  const [input, setInput] = useState(() => formatCode(code));
  const [preview, setPreview] = useState<InvitePreview | null | undefined>(undefined); // undefined = loading
  const [error, setError] = useState<string | null>(null);
  const [bring, setBring] = useState(true);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (!code) {
      setPreview(null);
      return;
    }
    if (!online) return;
    let cancelled = false;
    setPreview(undefined);
    setError(null);
    previewInvite(code)
      .then((p) => !cancelled && setPreview(p))
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Couldn't check that code");
        setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [code, online]);

  const alone = (hh?.members.length ?? 1) <= 1;
  const others = (hh?.members.length ?? 1) - 1;
  const myCount = items.length;

  function leavePage(to = "/") {
    clearPendingInvite();
    router.replace(to);
  }

  async function join() {
    if (!user || !preview) return;
    setJoining(true);
    try {
      await syncNow();
      if (readOps(user.id).length) throw new Error("Some of your changes haven't synced yet. Try again in a moment.");
      // Always send the choice. The database ignores it unless you're the only member, and this
      // device's member count can be out of date (sending false then would delete your items).
      await joinHousehold(code, bring);
      void cleanUpPhotos(); // "Start fresh" deletes your old receipts; this removes their photos
      clearPendingInvite();
      await resetAfterSwitch();
      toast.success(`Welcome to ${preview.name}!`, { description: "You're now sharing one inventory." });
      router.replace("/");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't join the household");
    } finally {
      setJoining(false);
    }
  }

  function submitCode(e: FormEvent) {
    e.preventDefault();
    const c = normalizeCode(input);
    if (c === code) {
      setPreview(undefined);
      setCode("");
      setTimeout(() => setCode(c)); // re-check the same code
    } else {
      setCode(c);
    }
  }

  let body: ReactNode;
  if (!online) {
    body = (
      <Card className="text-center">
        <CloudOff className="mx-auto size-8 text-amber-500" />
        <h1 className="mt-3 text-lg font-semibold">You&apos;re offline</h1>
        <p className="mt-1 text-sm text-zinc-500">Joining a household needs internet. Reconnect and this page will continue.</p>
      </Card>
    );
  } else if (code && preview === undefined) {
    body = (
      <Card className="flex items-center justify-center gap-2 py-12 text-sm text-zinc-500">
        <LoaderCircle className="size-4 animate-spin" /> Checking invite…
      </Card>
    );
  } else if (preview && preview.already_member) {
    body = (
      <Card className="text-center">
        <div className="text-4xl">🏠</div>
        <h1 className="mt-3 text-lg font-semibold">You&apos;re already in {preview.name}</h1>
        <Button className="mt-5" onClick={() => leavePage("/")}>
          Go to your kitchen
        </Button>
      </Card>
    );
  } else if (preview && preview.full) {
    body = (
      <Card className="text-center">
        <div className="text-4xl">🏠</div>
        <h1 className="mt-3 text-lg font-semibold">{preview.name} is full</h1>
        <p className="mt-1 text-sm text-zinc-500">A household can have up to 10 members. Ask the owner to make room.</p>
        <Button className="mt-5" variant="secondary" onClick={() => leavePage("/")}>
          Back
        </Button>
      </Card>
    );
  } else if (preview) {
    body = (
      <Card className="p-6 text-center shadow-xl shadow-zinc-900/5">
        <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-emerald-50 text-3xl dark:bg-emerald-500/10">🏠</span>
        <p className="mt-4 text-sm text-zinc-500">
          {preview.owner_name ? `${preview.owner_name} invited you to join` : "You've been invited to join"}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{preview.name}</h1>
        <p className="mt-1 text-sm text-zinc-500">
          {preview.member_count} member{preview.member_count === 1 ? "" : "s"} · shared inventory, shopping list &amp; price history
        </p>

        <div className="mt-6 space-y-2 text-left">
          {alone ? (
            myCount > 0 && (
              <>
                <p className="text-sm font-medium">You have {myCount} item{myCount === 1 ? "" : "s"} in your kitchen now:</p>
                <Choice
                  checked={bring}
                  onSelect={() => setBring(true)}
                  title={`Bring my ${myCount} item${myCount === 1 ? "" : "s"}`}
                  description="Matching items are combined. Your purchase history and receipts come too."
                />
                <Choice
                  checked={!bring}
                  onSelect={() => setBring(false)}
                  title="Start fresh"
                  description={`Your current ${myCount} item${myCount === 1 ? "" : "s"} and their history will be deleted.`}
                  danger
                />
              </>
            )
          ) : (
            <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              You&apos;ll leave “{hh?.name}”. Its items stay with the other {others === 1 ? "member" : `${others} members`}.
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-col gap-2">
          <Button size="lg" onClick={join} disabled={joining}>
            {joining && <LoaderCircle className="size-4 animate-spin" />}
            Join {preview.name}
          </Button>
          <Button variant="ghost" onClick={() => leavePage("/")}>
            Not now
          </Button>
        </div>
      </Card>
    );
  } else {
    body = (
      <Card className="p-6 text-center">
        <span className="mx-auto grid size-16 place-items-center rounded-2xl bg-zinc-100 text-3xl dark:bg-zinc-800">🔑</span>
        <h1 className="mt-4 text-xl font-semibold">Join a household</h1>
        {code ? (
          <p className="mt-1 text-sm text-rose-700 dark:text-rose-400">{error ?? "We couldn't find that invite. Check the code, or ask for a new one."}</p>
        ) : (
          <p className="mt-1 text-sm text-zinc-500">Enter the invite code you were sent.</p>
        )}
        <form onSubmit={submitCode} className="mt-5 space-y-3">
          <Input
            aria-label="Invite code"
            autoFocus
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            placeholder="ABCDE-23456"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="h-12 text-center font-mono text-lg uppercase tracking-[0.2em]"
          />
          <Button type="submit" size="lg" className="w-full" disabled={normalizeCode(input).length < 6}>
            Continue
          </Button>
          <Button variant="ghost" className="w-full" onClick={() => leavePage("/settings#household")}>
            Back
          </Button>
        </form>
      </Card>
    );
  }

  return <div className="mx-auto max-w-md pt-4 md:pt-10">{body}</div>;
}

function Choice({
  checked,
  onSelect,
  title,
  description,
  danger,
}: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  description: string;
  danger?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition",
        checked
          ? danger
            ? "border-rose-400 bg-rose-50/60 dark:bg-rose-500/10"
            : "border-emerald-500 bg-emerald-50/60 dark:bg-emerald-500/10"
          : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800",
      )}
    >
      <input type="radio" name="bring" checked={checked} onChange={onSelect} className={cn("mt-1 size-4", danger ? "accent-rose-600" : "accent-emerald-600")} />
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-zinc-500">{description}</span>
      </span>
    </label>
  );
}
