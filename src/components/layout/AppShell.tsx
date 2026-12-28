"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { OrientationController } from "./OrientationController";
import { PlayerProfileModal } from "@/components/squad/PlayerProfileModal";
import { useGameStore } from "@/state/gameStore";
import { useAutoLoadSave } from "@/hooks/useSaveGame";

export function AppShell({ children }: { children: React.ReactNode }) {
  // Auto-load on every route, not just `/` — refreshing/deep-linking /squad
  // previously showed "No save loaded" even though the save was in IndexedDB.
  useAutoLoadSave();
  const flushPendingSave = useGameStore((s) => s.flushPendingSave);
  const pathname = usePathname();

  // Mobile OSes background/kill tabs aggressively and without warning — the
  // debounced autosave in mutateWorld could still be mid-wait when that
  // happens, silently dropping whatever the user just did. Flushing
  // immediately on the earliest signal the tab might be going away (hidden,
  // pagehide, or actual unload) closes that gap.
  useEffect(() => {
    function handleHidden() {
      if (document.visibilityState === "hidden") void flushPendingSave();
    }
    document.addEventListener("visibilitychange", handleHidden);
    window.addEventListener("pagehide", () => void flushPendingSave());
    window.addEventListener("beforeunload", () => void flushPendingSave());
    return () => {
      document.removeEventListener("visibilitychange", handleHidden);
    };
  }, [flushPendingSave]);

  return (
    <div className="flex h-dvh overflow-hidden">
      <OrientationController />
      <PlayerProfileModal />
      <Sidebar />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pb-4 pt-2 md:px-6 land:px-3 land:pb-2 land:pt-1.5">
          <div key={pathname} className="tl-page-in mx-auto max-w-[1600px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
