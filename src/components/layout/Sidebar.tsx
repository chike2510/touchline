"use client";
import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Inbox, Users, ClipboardList, Dumbbell, CalendarDays, Search,
  ArrowLeftRight, Briefcase, Shield, Landmark, Sprout, Stethoscope, Trophy, Database, Settings, Star, ChevronsLeft, ChevronsRight,
} from "lucide-react";
import { useGameStore } from "@/state/gameStore";
import { ClubCrest } from "@/components/ui/ClubCrest";

// Order matches the reference sidebar exactly.
const NAV_ITEMS = [
  { href: "/home", label: "Home", Icon: LayoutDashboard },
  { href: "/inbox", label: "Inbox", Icon: Inbox },
  { href: "/squad", label: "Squad", Icon: Users },
  { href: "/tactics", label: "Tactics", Icon: ClipboardList },
  { href: "/training", label: "Training", Icon: Dumbbell },
  { href: "/schedule", label: "Schedule", Icon: CalendarDays },
  { href: "/scouting", label: "Scouting", Icon: Search },
  { href: "/transfers", label: "Transfers", Icon: ArrowLeftRight },
  { href: "/staff", label: "Staff", Icon: Briefcase },
  { href: "/club", label: "Club", Icon: Shield },
  { href: "/finances", label: "Finances", Icon: Landmark },
  { href: "/youth", label: "Youth Academy", Icon: Sprout },
  { href: "/medical", label: "Medical Centre", Icon: Stethoscope },
  { href: "/competitions", label: "Competitions", Icon: Trophy },
  { href: "/data-hub", label: "Data Hub", Icon: Database },
  { href: "/settings", label: "Settings", Icon: Settings },
] as const;

export function Sidebar() {
  const pathname = usePathname();
  // Landscape phone: slim icon rail that expands to labelled nav on tap
  // (floating-rail pattern); portrait/desktop layouts unchanged.
  const [railExpanded, setRailExpanded] = useState(false);
  const world = useGameStore((s) => s.world);
  const meta = useGameStore((s) => s.meta);
  const club = world ? world.clubs[world.userClubId] : undefined;
  const manager = world ? world.managers[world.userManagerId] : undefined;
  const boardConfidence = club?.boardConfidence ?? 0;
  // Sliding active indicator: measured from the active link so it stretches
  // and settles between items instead of the highlight teleporting.
  const navRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const nav = navRef.current;
      const activeEl = nav?.querySelector<HTMLElement>('[data-nav-active="true"]');
      if (nav && activeEl) setIndicator({ top: activeEl.offsetTop, height: activeEl.offsetHeight });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [pathname, railExpanded]);
  const reputationStars = Math.round((manager?.reputation ?? 0) / 40); // 1-200 -> 0-5

  return (
    <aside
      data-testid="sidebar"
      data-rail-expanded={railExpanded}
      className={`glass-panel flex h-dvh w-16 shrink-0 flex-col overflow-y-auto rounded-none border-y-0 border-l-0 transition-[width] duration-200 ease-out md:w-60 ${railExpanded ? "land:!w-52" : "land:!w-14"}`}
    >
      <div className="flex shrink-0 items-center gap-2.5 border-b border-glass-border px-2.5 py-3 md:px-4 land:justify-center land:px-1 land:py-2">
        <ClubCrest clubId={club?.id} abbreviation={club?.abbreviation ?? "TL"} color={club?.colors.primary} size={32} />
        <div className={`hidden min-w-0 md:block ${railExpanded ? "land:!block" : "land:!hidden"}`}>
          <p className="truncate text-sm font-semibold leading-tight text-ink-100">{club?.name ?? meta?.clubName ?? "Touchline"}</p>
          <p className="truncate text-[11px] leading-tight text-ink-500">{manager ? `${manager.firstName} ${manager.lastName}` : "No manager"}</p>
        </div>
      </div>

      <nav ref={navRef} className="relative flex flex-1 flex-col gap-0.5 px-1.5 py-2 md:px-2.5 land:gap-0 land:px-1 land:py-1">
        <span
          aria-hidden
          className="tl-indicator pointer-events-none absolute left-0 top-0 w-[3px] rounded-full bg-accent-500 shadow-glow"
          style={{
            height: indicator?.height ?? 0,
            opacity: indicator ? 1 : 0,
            transform: `translateY(${indicator?.top ?? 0}px)`,
          }}
        />
        {NAV_ITEMS.map(({ href, label, Icon }) => {
          // Normalise trailing slash (static export serves /home/) so the
          // Home item and its sliding indicator activate correctly.
          const path = pathname?.replace(/\/$/, "") || "/";
          const active = path === href || (href !== "/home" && path.startsWith(href));
          return (
            <Link
              key={href}
              href={href}
              title={label}
              data-nav-active={active}
              className={`tl-press flex items-center gap-2.5 rounded-card px-2.5 py-2 text-[13px] land:py-[5px] ${railExpanded ? "land:justify-start land:px-2.5" : "land:justify-center land:px-1"} ${
                active
                  ? "bg-accent-500/12 font-medium text-accent-300"
                  : "text-ink-300 hover:bg-navy-700/60 hover:text-ink-100"
              }`}
            >
              <Icon size={16} strokeWidth={active ? 2.2 : 1.8} aria-hidden className={`shrink-0 ${active ? "tl-pop" : ""}`} />
              <span className={`hidden truncate md:inline ${railExpanded ? "land:!inline" : "land:!hidden"}`}>{label}</span>
            </Link>
          );
        })}
        <button
          onClick={() => setRailExpanded((v) => !v)}
          aria-label={railExpanded ? "Collapse navigation" : "Expand navigation"}
          data-testid="rail-toggle"
          className="tl-press mt-1 hidden items-center gap-2.5 rounded-card px-2.5 py-[5px] text-[13px] text-ink-400 hover:bg-navy-700/60 hover:text-ink-100 land:flex"
        >
          {railExpanded ? <ChevronsLeft size={16} className="shrink-0" /> : <ChevronsRight size={16} className="shrink-0" />}
          {railExpanded && <span className="truncate">Collapse</span>}
        </button>
      </nav>

      <div className="hidden shrink-0 flex-col gap-2 border-t border-glass-border px-4 py-3 md:flex land:!hidden">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-accent-500/30 to-pulse-500/30 text-[11px] font-semibold text-ink-100 ring-1 ring-glass-border">
            {manager ? `${manager.firstName[0]}${manager.lastName[0]}` : "?"}
          </div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium leading-tight text-ink-100">
              {manager ? `${manager.firstName} ${manager.lastName}` : "No manager"}
            </p>
            <p className="text-[11px] leading-tight text-ink-500">Manager</p>
          </div>
        </div>

        <div>
          <p className="mb-0.5 text-[10px] uppercase tracking-wide text-ink-500">Reputation</p>
          <div className="flex gap-0.5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Star
                key={i}
                size={13}
                className={i < reputationStars ? "fill-warning-500 text-warning-500" : "text-navy-600"}
              />
            ))}
          </div>
        </div>

        <div>
          <div className="mb-0.5 flex items-center justify-between text-[11px] text-ink-500">
            <span>Board Confidence</span>
            <span className="text-ink-200">{boardConfidence}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-navy-700">
            <div className="tl-bar h-full rounded-full bg-positive-500" style={{ width: `${boardConfidence}%` }} />
          </div>
        </div>
      </div>
    </aside>
  );
}

export { NAV_ITEMS };
