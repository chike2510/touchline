// ============================================================================
// x/y coordinates (0-100 scale, attacking toward y=100) for each slot in a
// formation, in the same order as FORMATION_SLOTS in aiTactics.ts. Shared by
// the Tactics page (static formation board) and the Matchday pitch
// visualization (live player dots), so both render the same shape.
//
// Managers can drag players to custom positions on the Formation tab; those
// live on PhaseShape.customPositions (keyed by slot index) and are merged
// over these defaults by resolveShapeCoords — every consumer (tactics board,
// matchday pitch, effectiveness, match engine) resolves through here so the
// custom shape is the shape everywhere, never just a picture.
// ============================================================================
import type { ID, PhaseShape, PositionCode } from "@/domain/types";

export interface PitchCoord { x: number; y: number }

export const FORMATION_COORDS: Record<string, PitchCoord[]> = {
  "4-3-3": [
    { x: 50, y: 5 },   // GK
    { x: 15, y: 22 },  // LB
    { x: 38, y: 18 },  // CB
    { x: 62, y: 18 },  // CB
    { x: 85, y: 22 },  // RB
    { x: 35, y: 45 },  // CM
    { x: 50, y: 38 },  // CDM
    { x: 65, y: 45 },  // CM
    { x: 15, y: 75 },  // LW
    { x: 50, y: 85 },  // ST
    { x: 85, y: 75 },  // RW
  ],
  "4-4-2": [
    { x: 50, y: 5 },
    { x: 15, y: 22 },
    { x: 38, y: 18 },
    { x: 62, y: 18 },
    { x: 85, y: 22 },
    { x: 15, y: 50 },
    { x: 38, y: 48 },
    { x: 62, y: 48 },
    { x: 85, y: 50 },
    { x: 40, y: 82 },
    { x: 60, y: 82 },
  ],
  "4-2-3-1": [
    { x: 50, y: 5 },
    { x: 15, y: 22 },
    { x: 38, y: 18 },
    { x: 62, y: 18 },
    { x: 85, y: 22 },
    { x: 38, y: 40 },
    { x: 62, y: 40 },
    { x: 50, y: 60 },
    { x: 18, y: 75 },
    { x: 82, y: 75 },
    { x: 50, y: 88 },
  ],
  "3-5-2": [
    { x: 50, y: 5 },
    { x: 30, y: 18 },
    { x: 50, y: 15 },
    { x: 70, y: 18 },
    { x: 10, y: 45 },
    { x: 35, y: 48 },
    { x: 50, y: 42 },
    { x: 65, y: 48 },
    { x: 90, y: 45 },
    { x: 40, y: 82 },
    { x: 60, y: 82 },
  ],
  "4-1-4-1": [
    { x: 50, y: 5 },
    { x: 15, y: 22 },
    { x: 38, y: 18 },
    { x: 62, y: 18 },
    { x: 85, y: 22 },
    { x: 50, y: 38 },
    { x: 15, y: 55 },
    { x: 38, y: 52 },
    { x: 62, y: 52 },
    { x: 85, y: 55 },
    { x: 50, y: 85 },
  ],
  "3-4-3": [
    { x: 50, y: 5 },   // GK
    { x: 30, y: 18 },  // CB
    { x: 50, y: 15 },  // CB
    { x: 70, y: 18 },  // CB
    { x: 12, y: 50 },  // LM
    { x: 38, y: 46 },  // CM
    { x: 62, y: 46 },  // CM
    { x: 88, y: 50 },  // RM
    { x: 18, y: 82 },  // LW
    { x: 50, y: 88 },  // ST
    { x: 82, y: 82 },  // RW
  ],
  "5-3-2": [
    { x: 50, y: 5 },   // GK
    { x: 8, y: 42 },   // LWB
    { x: 32, y: 18 },  // CB
    { x: 50, y: 15 },  // CB
    { x: 68, y: 18 },  // CB
    { x: 92, y: 42 },  // RWB
    { x: 32, y: 50 },  // CM
    { x: 50, y: 45 },  // CM
    { x: 68, y: 50 },  // CM
    { x: 40, y: 84 },  // ST
    { x: 60, y: 84 },  // ST
  ],
  "4-4-1-1": [
    { x: 50, y: 5 },   // GK
    { x: 15, y: 22 },  // LB
    { x: 38, y: 18 },  // CB
    { x: 62, y: 18 },  // CB
    { x: 85, y: 22 },  // RB
    { x: 15, y: 50 },  // LM
    { x: 38, y: 48 },  // CM
    { x: 62, y: 48 },  // CM
    { x: 85, y: 50 },  // RM
    { x: 50, y: 70 },  // CF (deep-lying forward)
    { x: 50, y: 88 },  // ST
  ],
  "4-3-2-1": [
    { x: 50, y: 5 },   // GK
    { x: 15, y: 22 },  // LB
    { x: 38, y: 18 },  // CB
    { x: 62, y: 18 },  // CB
    { x: 85, y: 22 },  // RB
    { x: 35, y: 45 },  // CM
    { x: 50, y: 38 },  // CDM
    { x: 65, y: 45 },  // CM
    { x: 35, y: 68 },  // CAM
    { x: 65, y: 68 },  // CAM
    { x: 50, y: 88 },  // ST
  ],
  "3-2-5": [
    { x: 50, y: 5 },   // GK
    { x: 30, y: 16 },  // CB
    { x: 50, y: 12 },  // CB
    { x: 70, y: 16 },  // CB
    { x: 38, y: 38 },  // CM
    { x: 62, y: 38 },  // CM
    { x: 12, y: 78 },  // LW
    { x: 35, y: 68 },  // CAM (inside)
    { x: 50, y: 86 },  // ST
    { x: 65, y: 68 },  // CAM (inside)
    { x: 88, y: 78 },  // RW
  ],
  "5-4-1": [
    { x: 50, y: 5 },   // GK
    { x: 8, y: 40 },   // LWB
    { x: 32, y: 16 },  // CB
    { x: 50, y: 12 },  // CB
    { x: 68, y: 16 },  // CB
    { x: 92, y: 40 },  // RWB
    { x: 15, y: 60 },  // LM
    { x: 38, y: 56 },  // CM
    { x: 62, y: 56 },  // CM
    { x: 85, y: 60 },  // RM
    { x: 50, y: 86 },  // ST
  ],
};

export function coordsForFormation(formation: string): PitchCoord[] {
  return FORMATION_COORDS[formation] ?? FORMATION_COORDS["4-3-3"]!;
}

export function clampCoord(c: PitchCoord): PitchCoord {
  return {
    x: Math.max(4, Math.min(96, c.x)),
    y: Math.max(3, Math.min(95, c.y)),
  };
}

function isUsableCoord(c: unknown): c is PitchCoord {
  if (!c || typeof c !== "object") return false;
  const v = c as PitchCoord;
  return Number.isFinite(v.x) && Number.isFinite(v.y);
}

/** Default coords with any manually dragged slot positions merged over. */
export function resolveShapeCoords(shape: PhaseShape): PitchCoord[] {
  const defaults = coordsForFormation(shape.formation);
  const custom = shape.customPositions;
  if (!custom) return defaults;
  return defaults.map((d, i) => {
    const c = custom[i];
    return isUsableCoord(c) ? clampCoord(c) : d;
  });
}

export function hasCustomPositions(shape: PhaseShape): boolean {
  if (!shape.customPositions) return false;
  const defaults = coordsForFormation(shape.formation);
  return Object.entries(shape.customPositions).some(([i, c]) => {
    const d = defaults[Number(i)];
    return isUsableCoord(c) && !!d && (Math.abs(c.x - d.x) > 0.5 || Math.abs(c.y - d.y) > 0.5);
  });
}

export function customPositionCount(shape: PhaseShape): number {
  if (!shape.customPositions) return 0;
  const defaults = coordsForFormation(shape.formation);
  return Object.entries(shape.customPositions).filter(([i, c]) => {
    const d = defaults[Number(i)];
    return isUsableCoord(c) && !!d && (Math.abs(c.x - d.x) > 0.5 || Math.abs(c.y - d.y) > 0.5);
  }).length;
}

/**
 * Slot-ordered assignments: index i is the player occupying slot i of the
 * formation template (null if empty). Duplicate slot codes (two CBs) are
 * matched in template order — this is the canonical player<->slot-index
 * mapping the custom positions key off.
 */
export function orderAssignments(slots: PositionCode[], slotAssignments: Record<ID, PositionCode>): (string | null)[] {
  const remaining = new Map(Object.entries(slotAssignments));
  return slots.map((slotPos) => {
    const match = [...remaining.entries()].find(([, s]) => s === slotPos);
    if (match) { remaining.delete(match[0]); return match[0]; }
    return null;
  });
}

export function slotIndexForPlayer(
  slots: PositionCode[],
  slotAssignments: Record<ID, PositionCode>,
  playerId: ID
): number {
  return orderAssignments(slots, slotAssignments).indexOf(playerId);
}

export interface ShapeMetrics {
  /** Mean distance from the centre line (0-50) across outfield slots. */
  width: number;
  /** Mean depth y (0-100) across outfield slots — how high the block sits. */
  depth: number;
}

export function shapeMetrics(coords: PitchCoord[]): ShapeMetrics {
  const outfield = coords.slice(1); // exclude GK
  if (!outfield.length) return { width: 25, depth: 45 };
  return {
    width: outfield.reduce((a, c) => a + Math.abs(c.x - 50), 0) / outfield.length,
    depth: outfield.reduce((a, c) => a + c.y, 0) / outfield.length,
  };
}
