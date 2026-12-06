"use client";

import { useEffect } from "react";
import { toast } from "sonner";

function promptReload() {
  toast("PantryPal has been updated", {
    id: "pp-update",
    description: "Reload to get the latest version.",
    duration: Infinity,
    action: { label: "Reload", onClick: () => window.location.reload() },
  });
}

/** Registers the offline service worker (production builds only) and tells you when a new version is ready. */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    // While developing: remove any service worker and its caches left over from a production build,
    // otherwise an old version of the app can keep showing up on localhost.
    if (process.env.NODE_ENV !== "production") {
      void (async () => {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.filter((k) => k.startsWith("pp-")).map((k) => caches.delete(k)));
        }
        if (regs.length && navigator.serviceWorker.controller && !sessionStorage.getItem("pp-sw-cleared")) {
          sessionStorage.setItem("pp-sw-cleared", "1");
          window.location.reload();
        }
      })();
      return;
    }

    const hadController = !!navigator.serviceWorker.controller;
    const onControllerChange = () => {
      if (hadController) promptReload();
    };
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "NEW_VERSION") promptReload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    navigator.serviceWorker.addEventListener("message", onMessage);

    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        void reg.update(); // check for a new version on every start
        await navigator.serviceWorker.ready;
        const urls = performance
          .getEntriesByType("resource")
          .map((e) => e.name)
          .filter((u) => u.startsWith(`${location.origin}/_next/static/`));
        (reg.active ?? navigator.serviceWorker.controller)?.postMessage({ type: "CACHE_URLS", urls });
      } catch (err) {
        console.warn("Offline support unavailable:", err);
      }
    };

    if (document.readyState === "complete") void register();
    else window.addEventListener("load", () => void register(), { once: true });

    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, []);

  return null;
}
