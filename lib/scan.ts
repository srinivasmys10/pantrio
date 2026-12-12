"use client";

import { aliasKey, loadAliases, type Alias } from "./inventory";
import { accessToken } from "./token";
import { nameKey, todayISO } from "./utils";
import type { Item, ScanResult, ScannedItem, StorageLocation } from "./types";

export type ReviewRow = ScannedItem & {
  key: string;
  include: boolean;
  /** The name Pantrio suggested (a correction you saved before, else the AI's), so an edit can be undone. */
  suggested?: string;
  /**
   * Remember this name for this receipt text next time (item_aliases, shared with the household).
   * Off by default when the same text is on several lines of the receipt: a store that prints a generic
   * name ("FRUIT & VEG") for different things would otherwise teach Pantrio one wrong name for all of them.
   * Missing (receipts saved by an older version) = on.
   */
  remember?: boolean;
};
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

  const token = await accessToken();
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
  const lines = new Map<string, number>();
  for (const it of result.items) lines.set(aliasKey(it.raw_text), (lines.get(aliasKey(it.raw_text)) ?? 0) + 1);
  return result.items.map((it, idx) => {
    const a = aliases.get(aliasKey(it.raw_text));
    const name = a?.name ?? it.name;
    return {
      ...it,
      name,
      suggested: name,
      remember: (lines.get(aliasKey(it.raw_text)) ?? 0) < 2,
      category: a?.category ?? it.category,
      location: (a?.location as StorageLocation | null) ?? it.location,
      key: `${idx}-${it.raw_text}`,
      include: true,
    };
  });
}

export const splitResult = ({ items: _items, ...meta }: ScanResult): ReceiptMeta => meta;

/* ---------------------------------------------------------------- editing names */

/** The same receipt text is on more than one line of this receipt (a generic name like "FRUIT & VEG"). */
export function isGeneric(row: Pick<ReviewRow, "raw_text">, rows: Pick<ReviewRow, "raw_text">[]) {
  const key = aliasKey(row.raw_text);
  return !!key && rows.filter((r) => aliasKey(r.raw_text) === key).length > 1;
}

/** You changed the name Pantrio suggested. */
export const isRenamed = (row: Pick<ReviewRow, "name" | "suggested">) =>
  row.suggested !== undefined && row.name.trim().replace(/\s+/g, " ") !== row.suggested.trim().replace(/\s+/g, " ");

/**
 * After you rename a line: if the new name is something already in your kitchen, take its category and place,
 * so the purchase tops up that item instead of adding a near-duplicate in another spot. Returns the changes, or null.
 */
export function matchKitchen(row: Pick<ReviewRow, "name" | "category" | "location">, items: Pick<Item, "name" | "category" | "location">[]) {
  const key = nameKey(row.name);
  if (!key) return null;
  const same = items.filter((i) => nameKey(i.name) === key);
  if (!same.length) return null;
  const match = same.find((i) => i.location === row.location) ?? same[0];
  const patch: Partial<Pick<ReviewRow, "name" | "category" | "location">> = {};
  if (match.name !== row.name) patch.name = match.name; // "milk" -> "Milk", as it's written in your kitchen
  if (match.category && match.category !== row.category) patch.category = match.category;
  if (match.location !== row.location) patch.location = match.location;
  return Object.keys(patch).length ? patch : null;
}

/** Names to remember for next time: the lines you're adding, except the ones you said not to remember. */
export const aliasesToSave = <R extends Pick<ReviewRow, "include" | "name" | "remember">>(rows: R[]) =>
  rows.filter((r) => r.include && r.name.trim() && r.remember !== false);
