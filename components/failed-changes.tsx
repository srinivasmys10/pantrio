"use client";

import { RotateCcw, TriangleAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { discardFailed, retryFailed, useFailedOps, type FailedOp } from "@/lib/offline";
import { Button, Card } from "./ui";

/** A short, human description of a change the server refused. */
function describe({ op }: FailedOp): string {
  switch (op.kind) {
    case "insert":
      return `Add “${op.row.name}” to your kitchen`;
    case "update":
      return "Edit an item";
    case "delta":
    case "set_qty":
      return "Change an item's amount";
    case "delete":
      return "Remove an item";
    case "purchase":
      return "Save a purchase to price history";
    case "list_insert":
      return `Add “${op.row.name}” to the shopping list`;
    case "list_update":
      return "Edit a shopping list entry";
    case "list_delete":
      return "Remove a shopping list entry";
    case "recipe_cooked":
      return "Mark a recipe as cooked";
    case "plan_insert":
      return `Add “${op.row.title}” to the menu`;
    case "plan_update":
      return "Change a dish on the menu";
    case "plan_delete":
      return "Remove a dish from the menu";
  }
}

/**
 * Changes made on this device that the server refused (not a network problem: those retry by themselves).
 * They're kept here instead of being thrown away. Hidden when there are none.
 */
export function FailedChanges() {
  const uid = useAuth().user?.id;
  const failed = useFailedOps(uid);
  if (!uid || failed.length === 0) return null;

  const shown = failed.slice(-8).reverse();
  const hidden = failed.length - shown.length;

  return (
    <section id="failed" aria-labelledby="failed-title" className="scroll-mt-20 md:scroll-mt-8">
      <Card className="border-amber-300/70 bg-amber-50/60 dark:border-amber-500/30 dark:bg-amber-500/5">
        <div className="flex items-start gap-3">
          <TriangleAlert className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0 flex-1">
            <h2 id="failed-title" className="font-semibold">
              {failed.length === 1 ? "1 change couldn't be saved" : `${failed.length} changes couldn't be saved`}
            </h2>
            <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">
              The server turned these down, so they're kept here rather than lost. Retry them, or discard them if they're no longer needed.
            </p>
            <ul className="mt-3 space-y-1.5 text-sm">
              {shown.map((f) => (
                <li key={f.op.id} className="min-w-0">
                  <span className="font-medium">{describe(f)}</span>
                  {f.message && <span className="block truncate text-xs text-zinc-500">{f.message}</span>}
                </li>
              ))}
              {hidden > 0 && <li className="text-xs text-zinc-500">…and {hidden} more</li>}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() => {
                  retryFailed(uid);
                  toast("Trying again…");
                }}
              >
                <RotateCcw className="size-4" /> Retry
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  if (window.confirm(`Discard ${failed.length === 1 ? "this change" : `these ${failed.length} changes`}? This can't be undone.`)) discardFailed(uid);
                }}
              >
                <Trash2 className="size-4" /> Discard
              </Button>
            </div>
          </div>
        </div>
      </Card>
    </section>
  );
}
