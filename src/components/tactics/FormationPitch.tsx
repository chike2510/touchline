"use client";
import { useEffect, useState } from "react";
import type { Player, PositionCode } from "@/domain/types";
import type { PitchCoord } from "@/engines/tactics/positionCoords";

export function caToOverall(ca: number): number {
  return Math.max(1, Math.min(99, Math.round(ca / 1.9)));
}

export function FormationPitch({
  coords, slotPositions, assignments, players, onSlotClick, selectedSlot, roleLabels, suitability, fill = false,
}: {
  coords: PitchCoord[];
  slotPositions: PositionCode[];
  assignments: (string | null)[];
  players: Record<string, Player>;
  onSlotClick: (slotIndex: number) => void;
  selectedSlot: number | null;
  roleLabels?: (string | undefined)[];
  suitability?: (number | undefined)[]; // 0-100 per slot, ring colour
  fill?: boolean; // stretch to the parent box instead of a fixed aspect ratio (Formation tab)
}) {
  // Phone landscape: rotate the pitch horizontal (GK left, attack right,
  // FM Mobile style) — a portrait 3/4 pitch cannot fit a 390px-tall screen
  // at a readable size.
  const [horizontal, setHorizontal] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(orientation: landscape) and (max-height: 500px)");
    const update = () => setHorizontal(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return (
    <div className={`glass-panel relative w-full overflow-hidden rounded-card shadow-panel ${fill ? "h-full" : ""}`} style={{ aspectRatio: fill ? undefined : horizontal ? "4 / 3" : "3 / 4", background: `repeating-linear-gradient(${horizontal ? "90deg" : "180deg"}, #0C2B1C 0 12.5%, #0A2417 12.5% 25%)` }}>
      <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(80% 55% at 50% 0%, rgba(120,255,190,0.14), transparent 60%)" }} />
      {/* Pitch markings */}
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" preserveAspectRatio="none">
        <rect x="2" y="2" width="96" height="96" fill="none" stroke="#245C3E" strokeWidth="0.4" />
        {horizontal ? (
          <>
            <line x1="50" y1="2" x2="50" y2="98" stroke="#245C3E" strokeWidth="0.3" />
            <circle cx="50" cy="50" r="9" fill="none" stroke="#245C3E" strokeWidth="0.3" />
            <rect x="2" y="22" width="14" height="56" fill="none" stroke="#245C3E" strokeWidth="0.3" />
            <rect x="84" y="22" width="14" height="56" fill="none" stroke="#245C3E" strokeWidth="0.3" />
          </>
        ) : (
          <>
            <line x1="2" y1="50" x2="98" y2="50" stroke="#245C3E" strokeWidth="0.3" />
            <circle cx="50" cy="50" r="9" fill="none" stroke="#245C3E" strokeWidth="0.3" />
            <rect x="22" y="2" width="56" height="14" fill="none" stroke="#245C3E" strokeWidth="0.3" />
            <rect x="22" y="84" width="56" height="14" fill="none" stroke="#245C3E" strokeWidth="0.3" />
          </>
        )}
      </svg>

      {coords.map((c, i) => {
        const playerId = assignments[i];
        const player = playerId ? players[playerId] : undefined;
        const isSelected = selectedSlot === i;
        return (
          <button
            key={i}
            onClick={() => onSlotClick(i)}
            className="group absolute flex min-h-[44px] min-w-[44px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-0.5"
            style={horizontal
              // Spread the width axis (x -> top) a touch: on a short landscape
              // pitch, 3-at-the-back / 3-5-2 tokens otherwise collide.
              ? { left: `${5 + c.y * 0.9}%`, top: `${Math.max(14, Math.min(86, 50 + (c.x - 50) * 1.12))}%` }
              : { left: `${c.x}%`, top: `${8 + (100 - c.y) * 0.84}%` }}
          >
            <div
              title={player && suitability?.[i] !== undefined ? `Role suitability ${Math.round(suitability[i]!)}/100` : undefined}
              className={`flex h-11 w-11 items-center land:h-8 land:w-8 land:text-[11px] justify-center rounded-full text-sm font-bold text-navy-950 shadow-glow transition-transform duration-150 group-hover:scale-110 group-active:scale-95 ${
                isSelected ? "ring-2 ring-pulse-400 ring-offset-2 ring-offset-transparent" : ""
              } ${player ? "bg-gradient-to-br from-white via-accent-400 to-accent-600" : "border-2 border-dashed border-ink-500 bg-navy-800 text-ink-500"}`}
              style={player && suitability?.[i] !== undefined ? { boxShadow: `0 0 0 2px ${suitability[i]! >= 70 ? "#2FE38A" : suitability[i]! >= 55 ? "#F5C445" : "#FF5A6E"}, 0 6px 16px rgba(0,0,0,0.5)` } : undefined}
            >
              {player ? caToOverall(player.currentAbility) : slotPositions[i]}
            </div>
            <span className={`max-w-[84px] truncate rounded bg-navy-950/85 px-1.5 py-px text-[11px] font-medium leading-tight land:max-w-[76px] land:text-[10px] text-ink-100 ${horizontal && i === 0 ? "land:-translate-x-2" : ""}`}>
              {player ? player.lastName : slotPositions[i]}
            </span>
            {player && roleLabels?.[i] && (
              <span className="rounded bg-accent-500/25 px-1.5 py-px text-[10px] font-bold leading-tight text-accent-400 land:hidden">
                {roleLabels[i]}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
