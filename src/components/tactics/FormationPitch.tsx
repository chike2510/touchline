"use client";
import { useEffect, useRef, useState } from "react";
import type { Player, PositionCode } from "@/domain/types";
import { clampCoord, type PitchCoord } from "@/engines/tactics/positionCoords";

export function caToOverall(ca: number): number {
  return Math.max(1, Math.min(99, Math.round(ca / 1.9)));
}

// Coord (x = width 0-100, y = depth 0-100 attacking up) <-> pitch percent.
// Phone landscape rotates the pitch horizontal (GK left, attack right, FM
// Mobile style); portrait keeps GK at the bottom. Both mappings are linear
// and invertible so dragging lands exactly where the finger lets go.
function coordToPercent(c: PitchCoord, horizontal: boolean): { left: number; top: number } {
  return horizontal
    ? { left: 5 + c.y * 0.9, top: 6 + c.x * 0.88 }
    : { left: 6 + c.x * 0.88, top: 8 + (100 - c.y) * 0.84 };
}

function percentToCoord(leftPct: number, topPct: number, horizontal: boolean): PitchCoord {
  return clampCoord(horizontal
    ? { x: (topPct - 6) / 0.88, y: (leftPct - 5) / 0.9 }
    : { x: (leftPct - 6) / 0.88, y: 100 - (topPct - 8) / 0.84 });
}

const DRAG_THRESHOLD_PX = 7;

interface DragState {
  slotIndex: number;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  active: boolean; // passed the threshold — a real drag, not a tap
  coord: PitchCoord;
}

export function FormationPitch({
  coords, slotPositions, assignments, players, onSlotClick, selectedSlot, roleLabels, suitability, fill = false,
  draggable = false, onPositionChange,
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
  draggable?: boolean; // drag discs to custom positions (Formation tab)
  onPositionChange?: (slotIndex: number, coord: PitchCoord) => void;
}) {
  const [horizontal, setHorizontal] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(orientation: landscape) and (max-height: 500px)");
    const update = () => setHorizontal(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const pitchRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  // Suppress the click that follows a completed drag so the editor doesn't
  // pop open when the manager was only repositioning a player.
  const suppressClickUntil = useRef(0);
  // Slot that just landed from a drag — plays the squash-settle once.
  const [settlingSlot, setSettlingSlot] = useState<number | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function setDragBoth(next: DragState | null) {
    dragRef.current = next;
    setDrag(next);
  }

  function pointerCoord(e: React.PointerEvent): PitchCoord | null {
    const el = pitchRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const leftPct = ((e.clientX - rect.left) / rect.width) * 100;
    const topPct = ((e.clientY - rect.top) / rect.height) * 100;
    return percentToCoord(leftPct, topPct, horizontal);
  }

  function handlePointerDown(e: React.PointerEvent, slotIndex: number) {
    if (!draggable || !assignments[slotIndex]) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragBoth({
      slotIndex,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      active: false,
      coord: coords[slotIndex]!,
    });
  }

  function handlePointerMove(e: React.PointerEvent) {
    const current = dragRef.current;
    if (!current || e.pointerId !== current.pointerId) return;
    const dist = Math.hypot(e.clientX - current.startClientX, e.clientY - current.startClientY);
    if (!current.active && dist < DRAG_THRESHOLD_PX) return;
    const coord = pointerCoord(e);
    if (!coord) return;
    setDragBoth({ ...current, active: true, coord });
  }

  function handlePointerUp(e: React.PointerEvent) {
    const current = dragRef.current;
    if (!current || e.pointerId !== current.pointerId) return;
    setDragBoth(null);
    if (current.active) {
      suppressClickUntil.current = Date.now() + 350;
      const rounded = {
        x: Math.round(current.coord.x * 10) / 10,
        y: Math.round(current.coord.y * 10) / 10,
      };
      onPositionChange?.(current.slotIndex, rounded);
      setSettlingSlot(current.slotIndex);
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => setSettlingSlot(null), 320);
    }
  }

  function handlePointerCancel(e: React.PointerEvent) {
    const current = dragRef.current;
    if (current && e.pointerId === current.pointerId) setDragBoth(null);
  }

  const dragging = drag?.active === true;

  return (
    <div
      ref={pitchRef}
      data-testid="formation-pitch"
      className={`glass-panel relative w-full overflow-hidden rounded-card shadow-panel ${fill ? "h-full" : ""} ${dragging ? "ring-2 ring-accent-400/70" : ""}`}
      style={{ aspectRatio: fill ? undefined : horizontal ? "4 / 3" : "3 / 4", background: `repeating-linear-gradient(${horizontal ? "90deg" : "180deg"}, #0C2B1C 0 12.5%, #0A2417 12.5% 25%)` }}
    >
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
        const isDraggingThis = dragging && drag.slotIndex === i;
        const effective = isDraggingThis ? drag.coord : c;
        const pos = coordToPercent(effective, horizontal);
        return (
          <button
            key={i}
            data-slot-index={i}
            data-player-name={player?.lastName ?? ""}
            onClick={() => {
              if (Date.now() < suppressClickUntil.current) return;
              onSlotClick(i);
            }}
            onPointerDown={(e) => handlePointerDown(e, i)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            className={`group absolute flex min-h-[44px] min-w-[44px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-0.5 ${draggable && player ? "cursor-grab active:cursor-grabbing" : ""}`}
            style={{
              left: `${pos.left}%`,
              top: `${pos.top}%`,
              zIndex: isDraggingThis ? 30 : isSelected ? 20 : 10,
              // While dragging, the disc must track the finger 1:1 — no
              // transition, and touch-action none so the page doesn't
              // scroll/zoom away mid-drag on a phone.
              touchAction: draggable ? "none" : undefined,
              userSelect: draggable ? "none" : undefined,
              WebkitUserSelect: draggable ? "none" : undefined,
            }}
          >
            <div
              title={player && suitability?.[i] !== undefined ? `Role suitability ${Math.round(suitability[i]!)}/100` : undefined}
              className={`tl-disc flex h-11 w-11 items-center land:h-8 land:w-8 land:text-[11px] justify-center rounded-full text-sm font-bold text-navy-950 shadow-glow ${
                isDraggingThis ? "tl-disc-dragging ring-2 ring-white" : settlingSlot === i ? "tl-disc-settle" : ""
              } ${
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
