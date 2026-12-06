"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CloudOff,
  Copy,
  Crown,
  DoorOpen,
  House,
  KeyRound,
  LogOut,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Share2,
  UserMinus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar } from "@/components/avatar";
import { Badge, Button, Card, Input, Label } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import {
  HOUSEHOLD_KEY,
  formatCode,
  inviteLink,
  leaveHousehold,
  memberName,
  normalizeCode,
  removeMember,
  renameHousehold,
  resetInviteCode,
  setDisplayName,
  useHousehold,
  useResetAfterSwitch,
  type Member,
} from "@/lib/household";
import { readOps, syncNow, useOnline } from "@/lib/offline";
import { useSignOut } from "@/components/sign-out";

export default function HouseholdPage() {
  const { user } = useAuth();
  const { data: hh, isError, refetch, isFetching } = useHousehold();
  const online = useOnline();
  const qc = useQueryClient();
  const router = useRouter();
  const resetAfterSwitch = useResetAfterSwitch();
  const signOut = useSignOut();
  const [busy, setBusy] = useState<string | null>(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [myName, setMyName] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");

  if (!hh) return isError ? <SetupNeeded onRetry={() => void refetch()} retrying={isFetching} /> : <PageSkeleton />;

  const isOwner = hh.my_role === "owner";
  const me = hh.members.find((m) => m.user_id === user?.id);
  const others = hh.members.filter((m) => m.user_id !== user?.id);
  const myNameValue = myName ?? me?.display_name ?? "";

  async function run(key: string, fn: () => Promise<unknown>, success?: string) {
    setBusy(key);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: HOUSEHOLD_KEY });
      if (success) toast.success(success);
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function saveHouseholdName(e: FormEvent) {
    e.preventDefault();
    if (await run("rename", () => renameHousehold(nameDraft.trim()), "Household renamed")) setEditingName(false);
  }

  async function saveMyName(e: FormEvent) {
    e.preventDefault();
    if (await run("name", () => setDisplayName(myNameValue.trim()), "Name updated")) setMyName(null);
  }

  async function share() {
    const link = inviteLink(hh!.invite_code);
    const text = `Join "${hh!.name}" on Pantrio so we can share our grocery inventory. Invite code: ${formatCode(hh!.invite_code)}`;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: "Join my Pantrio kitchen", text, url: link });
      } else {
        await navigator.clipboard.writeText(`${text}\n${link}`);
        toast.success("Invite link copied");
      }
    } catch {
      /* cancelled */
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(formatCode(hh!.invite_code));
      toast.success("Code copied");
    } catch {
      toast.error("Couldn't copy. Select the code and copy it instead.");
    }
  }

  function resetCode() {
    if (!window.confirm("Make a new invite code? The old code and links will stop working. People already in the household stay.")) return;
    void run("reset", resetInviteCode, "New invite code ready");
  }

  function remove(m: Member) {
    if (!window.confirm(`Remove ${memberName(m)} from “${hh!.name}”? They'll lose access to this kitchen and start a new, empty one.`)) return;
    void run(`remove:${m.user_id}`, () => removeMember(m.user_id), `${memberName(m)} removed`);
  }

  async function leave() {
    if (!user) return;
    const n = others.length;
    if (!window.confirm(`Leave “${hh!.name}”?\n\nYou'll start a new, empty kitchen. The items stay with the other ${n === 1 ? "member" : `${n} members`}.`)) return;
    setBusy("leave");
    try {
      await syncNow();
      if (readOps(user.id).length) throw new Error("Some changes haven't synced yet. Try again in a moment.");
      await leaveHousehold();
      await resetAfterSwitch();
      toast.success("You've left the household");
      router.push("/");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't leave the household");
    } finally {
      setBusy(null);
    }
  }

  function goJoin(e: FormEvent) {
    e.preventDefault();
    const c = normalizeCode(joinCode);
    if (c.length < 6) return void toast.error("Enter the invite code you were sent");
    router.push(`/join?code=${c}`);
  }

  return (
    <div className="space-y-5">
      <div className="pt-2 md:pt-0">
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Household</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Everyone here shares one inventory, shopping list and price history, kept in sync live.
        </p>
      </div>

      {!online && (
        <p className="flex items-center gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <CloudOff className="size-4 shrink-0" /> You&apos;re offline. You can look around, but household changes need internet.
        </p>
      )}

      {/* Household + members */}
      <Card>
        <div className="flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
            <House className="size-6" />
          </span>
          {editingName ? (
            <form onSubmit={saveHouseholdName} className="flex min-w-0 flex-1 items-center gap-2">
              <Input autoFocus maxLength={60} aria-label="Household name" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} />
              <Button type="submit" size="icon" aria-label="Save name" disabled={!nameDraft.trim() || busy === "rename"}>
                {busy === "rename" ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />}
              </Button>
              <Button variant="ghost" size="icon" aria-label="Cancel" onClick={() => setEditingName(false)}>
                <X className="size-4" />
              </Button>
            </form>
          ) : (
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 text-lg font-semibold">
                <span className="truncate">{hh.name}</span>
                {isOwner && (
                  <button
                    type="button"
                    aria-label="Rename household"
                    disabled={!online}
                    onClick={() => {
                      setNameDraft(hh.name);
                      setEditingName(true);
                    }}
                    className="rounded-full p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                )}
              </p>
              <p className="text-sm text-zinc-500">
                {hh.members.length} member{hh.members.length === 1 ? "" : "s"}
                {hh.members.length === 1 && " · invite someone to share your kitchen"}
              </p>
            </div>
          )}
        </div>

        <ul className="mt-4 divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
          {hh.members.map((m) => {
            const isMe = m.user_id === user?.id;
            return (
              <li key={m.user_id} className="flex items-center gap-3 py-3">
                <Avatar id={m.user_id} name={memberName(m)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {memberName(m)} {isMe && <span className="text-sm font-normal text-zinc-400">(you)</span>}
                  </p>
                  {m.email && <p className="truncate text-xs text-zinc-500">{m.email}</p>}
                </div>
                {m.role === "owner" && (
                  <Badge tone="emerald" className="gap-1">
                    <Crown className="size-3" /> Owner
                  </Badge>
                )}
                {isOwner && !isMe && (
                  <button
                    type="button"
                    aria-label={`Remove ${memberName(m)}`}
                    disabled={!online || busy === `remove:${m.user_id}`}
                    onClick={() => remove(m)}
                    className="grid size-9 place-items-center rounded-full text-zinc-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 dark:hover:bg-rose-500/10"
                  >
                    {busy === `remove:${m.user_id}` ? <LoaderCircle className="size-4 animate-spin" /> : <UserMinus className="size-4" />}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      {/* Invite */}
      <Card>
        <h2 className="flex items-center gap-2 font-semibold">
          <Users className="size-4 text-zinc-400" /> Invite someone
        </h2>
        <p className="mt-1 text-sm text-zinc-500">
          Send this code or link to your partner, family or flatmates. Once they join, they can see and edit everything in this kitchen.
        </p>
        <div className="mt-4 flex flex-col items-center gap-4 rounded-2xl bg-zinc-50 p-5 sm:flex-row sm:justify-between dark:bg-zinc-800/50">
          <p className="select-all font-mono text-2xl font-semibold tracking-[0.2em]">{formatCode(hh.invite_code)}</p>
          <div className="flex gap-2">
            <Button onClick={share}>
              <Share2 className="size-4" /> Share invite
            </Button>
            <Button variant="secondary" size="icon" aria-label="Copy code" onClick={copyCode}>
              <Copy className="size-4" />
            </Button>
          </div>
        </div>
        {isOwner && (
          <button
            type="button"
            onClick={resetCode}
            disabled={!online || busy === "reset"}
            className="mt-3 inline-flex items-center gap-1.5 text-sm text-zinc-500 transition hover:text-zinc-800 disabled:opacity-40 dark:hover:text-zinc-200"
          >
            <RefreshCw className={busy === "reset" ? "size-3.5 animate-spin" : "size-3.5"} /> Reset code (old invites stop working)
          </button>
        )}
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Card>
          <form onSubmit={saveMyName}>
            <Label htmlFor="my-name">Your name in this household</Label>
            <div className="flex gap-2">
              <Input id="my-name" maxLength={40} placeholder="e.g. Srini" value={myNameValue} onChange={(e) => setMyName(e.target.value)} />
              <Button
                type="submit"
                variant="secondary"
                disabled={!online || busy === "name" || !myNameValue.trim() || myNameValue.trim() === (me?.display_name ?? "")}
              >
                Save
              </Button>
            </div>
            <p className="mt-2 text-xs text-zinc-500">Shown to others in the member list and purchase history.</p>
          </form>
        </Card>

        <Card>
          <form onSubmit={goJoin}>
            <Label htmlFor="join-code">Join another household</Label>
            <div className="flex gap-2">
              <Input
                id="join-code"
                placeholder="ABCDE-23456"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className="font-mono uppercase tracking-wider"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
              />
              <Button type="submit" variant="secondary" disabled={!joinCode.trim()}>
                <KeyRound className="size-4" /> Continue
              </Button>
            </div>
            <p className="mt-2 text-xs text-zinc-500">You can be in one household at a time. You&apos;ll see the details before anything changes.</p>
          </form>
        </Card>
      </div>

      {others.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-rose-200/70 dark:border-rose-500/20">
          <div>
            <p className="font-semibold">Leave household</p>
            <p className="text-sm text-zinc-500">You&apos;ll get a new, empty kitchen. The items stay with the others.</p>
          </div>
          <Button variant="danger" onClick={leave} disabled={!online || busy === "leave"}>
            {busy === "leave" ? <LoaderCircle className="size-4 animate-spin" /> : <DoorOpen className="size-4" />} Leave
          </Button>
        </Card>
      )}
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">Signed in as</p>
          <p className="truncate text-sm text-zinc-500">{user?.email}</p>
        </div>
        <Button variant="secondary" onClick={() => void signOut()}>
          <LogOut className="size-4" /> Sign out
        </Button>
      </Card>
    </div>
  );
}

function SetupNeeded({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <Card className="mx-auto mt-8 max-w-md text-center">
      <div className="text-4xl">🏠</div>
      <h1 className="mt-3 text-lg font-semibold">Household sharing isn&apos;t set up yet</h1>
      <p className="mt-2 text-sm text-zinc-500">
        Run the latest <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">supabase/schema.sql</code> in Supabase&apos;s SQL
        Editor (it&apos;s safe to re-run), then try again. If you&apos;re offline, reconnect first.
      </p>
      <Button className="mt-5" variant="secondary" onClick={onRetry} disabled={retrying}>
        <RefreshCw className={retrying ? "size-4 animate-spin" : "size-4"} /> Try again
      </Button>
    </Card>
  );
}

function PageSkeleton() {
  return (
    <div className="space-y-5 pt-2 md:pt-0">
      <div className="h-9 w-40 animate-pulse rounded-xl bg-zinc-200/60 dark:bg-zinc-800/60" />
      <div className="h-56 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-800/60" />
      <div className="h-40 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-800/60" />
    </div>
  );
}
