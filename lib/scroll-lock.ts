"use client";

/**
 * One scroll lock for the whole app. Any number of sheets can hold it at once, and the page scrolls
 * again as soon as the last one lets go.
 *
 * (Each sheet used to save the page's overflow when it opened and put it back when it closed. When
 * one sheet closed while the next opened, e.g. "Open recipe" from the menu or "Form" from the +
 * screen, they put back each other's "hidden" and the page stayed frozen.)
 */

const holders = new Set<symbol>();
let saved: { overflow: string; paddingRight: string } | null = null;

function apply() {
  const body = document.body;
  if (holders.size && !saved) {
    saved = { overflow: body.style.overflow, paddingRight: body.style.paddingRight };
    // Laptops: keep the page from shifting sideways when the scrollbar disappears
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = "hidden";
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
  } else if (!holders.size && saved) {
    body.style.overflow = saved.overflow === "hidden" ? "" : saved.overflow;
    body.style.paddingRight = saved.paddingRight;
    saved = null;
  }
}

/** Stops the page behind from scrolling. Call the returned function to let go (safe to call twice). */
export function lockScroll(): () => void {
  if (typeof document === "undefined") return () => {};
  const id = Symbol("scroll-lock");
  holders.add(id);
  apply();
  return () => {
    if (holders.delete(id)) apply();
  };
}

/** Safety net (after moving to another page): nothing holds the lock but the page is frozen, so unfreeze it. */
export function unfreezeIfIdle() {
  if (typeof document === "undefined" || holders.size) return;
  saved = null;
  if (document.body.style.overflow === "hidden") document.body.style.overflow = "";
  document.body.style.paddingRight = "";
}
