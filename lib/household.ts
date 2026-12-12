"use client";

import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { clearLocal } from "./offline";
import { fetchWithTimeout } from "./retry";
import { supabase } from "./supabase";
import { accessToken } from "./token";

export type Member = {
  user_id: string;
  role: "owner" | "member";
  display_name: string | null;
  email: string | null;
  joined_at: string;
};

export type Household = {
  id: string;
  name: string;
  invite_code: string;
  my_role: "owner" | "member";
  members: Member[];
};

export type InvitePreview = {
  name: string;
  member_count: number;
  owner_name: string | null;
  already_member: boolean;
  full: boolean;
};

export const HOUSEHOLD_KEY = ["household"];
const cacheKey = (uid: string) => `pantrio:household:${uid}`;

function readCache(uid?: string): Household | undefined {
  if (!uid || typeof window === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(cacheKey(uid));
    return raw ? (JSON.parse(raw) as Household) : undefined;
  } catch {
    return undefined;
  }
}

/** Your household (created automatically the first time). Cached so it also shows offline. */
export function useHousehold() {
  const uid = useAuth().user?.id;
  return useQuery({
    queryKey: HOUSEHOLD_KEY,
    enabled: !!uid,
    retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_household");
      if (error) throw error;
      const hh = data as Household;
      try {
        localStorage.setItem(cacheKey(uid!), JSON.stringify(hh));
      } catch {}
      return hh;
    },
    initialData: () => readCache(uid),
    initialDataUpdatedAt: 0,
  });
}

export const memberName = (m: Pick<Member, "display_name" | "email">) =>
  m.display_name?.trim() || m.email?.split("@")[0] || "Member";

/* ---------- invite codes ---------- */

export const normalizeCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const formatCode = (c: string) => (c.length === 10 ? `${c.slice(0, 5)}-${c.slice(5)}` : c);
export const inviteLink = (code: string) => `${window.location.origin}/join?code=${code}`;

/* An invite link opened while signed out is remembered, so it survives signing up. */
const PENDING_KEY = "pantrio:pending-invite";
const PENDING_TTL = 7 * 86_400_000;

export function savePendingInvite(code: string) {
  const c = normalizeCode(code);
  if (!c) return;
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ code: c, at: Date.now() }));
  } catch {}
}

export function readPendingInvite(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const { code, at } = JSON.parse(raw) as { code: string; at: number };
    if (Date.now() - at > PENDING_TTL) {
      localStorage.removeItem(PENDING_KEY);
      return null;
    }
    return code;
  } catch {
    return null;
  }
}

export function clearPendingInvite() {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {}
}

/* ---------- actions (all need internet) ---------- */

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (!navigator.onLine) throw new Error("You're offline. Household changes need internet.");
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const previewInvite = (code: string) => call<InvitePreview | null>("preview_invite", { p_code: code });
export const joinHousehold = (code: string, bringItems: boolean) =>
  call<string>("join_household", { p_code: code, p_bring_items: bringItems });
export const leaveHousehold = () => call<string>("leave_household");
/** Removes a member and returns the household's NEW invite code (the old one is no longer valid). */
export const removeMember = (userId: string) => call<string>("remove_member", { p_user_id: userId });
export const renameHousehold = (name: string) => call<void>("rename_household", { p_name: name });
export const resetInviteCode = () => call<string>("reset_invite_code");
export const setDisplayName = (name: string) => call<void>("set_display_name", { p_name: name });

/** Asks the server to delete receipt photos left behind (e.g. after "Start fresh"). Best effort. */
export async function cleanUpPhotos() {
  try {
    const token = await accessToken();
    if (token) await fetchWithTimeout("/api/storage-cleanup", { method: "POST", headers: { Authorization: `Bearer ${token}` } }, 20_000);
  } catch {}
}

/** After joining or leaving: forget the old household's data on this device and load the new one. */
export function useResetAfterSwitch() {
  const qc = useQueryClient();
  const uid = useAuth().user?.id;
  return useCallback(async () => {
    if (uid) clearLocal(uid);
    await qc.resetQueries();
  }, [qc, uid]);
}
