"use client";

import { aliasKey, loadAliases, type Alias } from "./inventory";
import { supabase } from "./supabase";
import { todayISO } from "./utils";
import type { ScanResult, ScannedItem, StorageLocation } from "./types";

export type ReviewRow = ScannedItem & { key: string; include: boolean };
export type ReceiptMeta = Omit<ScanResult, "items">;

/**
 * offline     no connection: wait for one (never counts as a failed attempt)
 * temporary   server/AI busy, timeout, expired login: retry later with backoff
 * unreadable  the AI couldn't find items: retry once, then ask the user
 * rejected    bad request (e.g. too large): don't retry
 * limited     today's scan allowance is used up: wait until retryAt (never counts as a failed attempt)
 */
export type ScanErrorKind = "offline" | "temporary" | "unreadable" | "rejected" | "limited";

export class ScanError extends Error {
  kind: ScanErrorKind;
  /** For "limited": when the allowance resets (ms since epoch). */
  retryAt?: number;
  constructor(kind: ScanErrorKind, message: string, retryAt?: number) {
    super(message);
    this.name = "ScanError";
    this.kind = kind;
    this.retryAt = retryAt;
  }
}

const TIMEOUT_MS = 45_000;

/** Sends a (compressed) receipt photo to the AI and returns the items it found. */
/** `today` = the day the photo was taken, used to sanity-check the date printed on the receipt. */
export async function scanReceipt(image: Blob, opts: { today?: string } = {}): Promise<ScanResult> {
  if (!navigator.onLine) throw new ScanError("offline", "You're offline");

  const { data } = await supabase.auth.getSession(); // refreshes an expired token when online
  const token = data.session?.access_token;
  if (!token) throw new ScanError("temporary", "Waiting to sign in again");

  const body = new FormData();
  body.append("image", image, "receipt.jpg");
  body.append("today", opts.today ?? todayISO());
  body.append("locale", navigator.language || "en-AU");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch("/api/scan", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body,
      signal: ctrl.signal,
    });
  } catch {
    throw new ScanError(navigator.onLine ? "temporary" : "offline", "The connection dropped");
  } finally {
    clearTimeout(timer);
  }

  const json = (await res.json().catch(() => null)) as
    | (ScanResult & { error?: string; code?: string; resets_at?: string })
    | null;
  const message = json?.error;

  if (res.status === 429 && json?.code === "daily_limit") {
    const at = Date.parse(json.resets_at ?? "");
    throw new ScanError("limited", message ?? "Today's scan limit is reached", Number.isFinite(at) ? at : Date.now() + 3_600_000);
  }
  if (res.status === 401) throw new ScanError("temporary", "Waiting to sign in again");
  if (res.status === 502) throw new ScanError("unreadable", message ?? "Couldn't read this receipt");
  if (res.status >= 500 || res.status === 408 || res.status === 429 || (!res.ok && !json))
    throw new ScanError("temporary", message ?? "The scanner is busy");
  if (!res.ok) throw new ScanError("rejected", message ?? "This photo can't be scanned");

  if (!json?.items?.length) throw new ScanError("unreadable", "No grocery items found. Try a flatter, well-lit photo.");
  return json;
}

/** Turns a scan into editable review rows, applying names you corrected on earlier receipts. */
export async function toReviewRows(result: ScanResult): Promise<ReviewRow[]> {
  let aliases = new Map<string, Alias>();
  try {
    aliases = await loadAliases(result.items.map((i) => i.raw_text));
  } catch {
    /* offline: use the AI's names */
  }
  return result.items.map((it, idx) => {
    const a = aliases.get(aliasKey(it.raw_text));
    return {
      ...it,
      name: a?.name ?? it.name,
      category: a?.category ?? it.category,
      location: (a?.location as StorageLocation | null) ?? it.location,
      key: `${idx}-${it.raw_text}`,
      include: true,
    };
  });
}

export const splitResult = ({ items: _items, ...meta }: ScanResult): ReceiptMeta => meta;
