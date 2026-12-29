"use client";
import { useEffect } from "react";

// Module-level guard: registration must happen at most once per page load,
// even if the effect runs twice (React StrictMode double-invoke in dev) or
// the component remounts.
let registrationStarted = false;

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    if (registrationStarted) return;

    const register = () => {
      if (registrationStarted) return;
      registrationStarted = true;
      navigator.serviceWorker.register("/sw.js").catch((err) => {
        // Allow a later mount to retry after a transient failure.
        registrationStarted = false;
        console.error("Service worker registration failed:", err);
      });
    };

    // useEffect can run after the window `load` event has already fired
    // (fast/cached loads hydrate late), in which case a load listener
    // would never be called and offline mode would silently never arm.
    // If the document is already parsed, register immediately; only wait
    // for `load` while the page is still loading.
    if (document.readyState === "complete" || document.readyState === "interactive") {
      register();
      return;
    }
    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);
  return null;
}
