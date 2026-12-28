"use client";
import { useState } from "react";
import type { Player } from "@/domain/types";
import type { MatchState, PlayerMatchState } from "@/engines/match/matchTypes";

type Col = {
  key: string; label: string; title: string;
  value: (ps: PlayerMatchState) => number;
  format?: (ps: PlayerMatchState) => string;
};

const COLS: Col[] = [
  { key: "rating", label: "Rtg", title: "Rating", value: (p) => p.rating, format: (p) => p.rating.toFixed(1) },
  { key: "goals", label: "G", title: "Goals", value: (p) => p.goals },
  { key: "assists", label: "A", title: "Assists", value: (p) => p.assists },
  { key: "shots", label: "Sh", title: "Shots", value: (p) => p.shots },
  { key: "sot", label: "SOT", title: "Shots on target", value: (p) => p.shotsOnTarget },
  { key: "xg", label: "xG", title: "Expected goals", value: (p) => p.xg, format: (p) => p.xg.toFixed(2) },
  { key: "passes", label: "Pass", title: "Passes attempted", value: (p) => p.passes },
  { key: "passAcc", label: "Pass%", title: "Pass accuracy", value: (p) => (p.passes ? p.passesCompleted / p.passes : 0), format: (p) => (p.passes ? `${Math.round((p.passesCompleted / p.passes) * 100)}%` : "—") },
  { key: "keyPasses", label: "KP", title: "Key passes", value: (p) => p.keyPasses },
  { key: "tackles", label: "Tkl", title: "Tackles (won)", value: (p) => p.tackles, format: (p) => `${p.tackles} (${p.tacklesWon})` },
  { key: "interceptions", label: "Int", title: "Interceptions", value: (p) => p.interceptions },
  { key: "clearances", label: "Clr", title: "Clearances", value: (p) => p.clearances },
  { key: "duels", label: "Duels", title: "Duels won/total", value: (p) => p.duelsWon, format: (p) => `${p.duelsWon}/${p.duelsTotal}` },
  { key: "dribbles", label: "Drb", title: "Dribbles (completed)", value: (p) => p.dribbles, format: (p) => `${p.dribbles} (${p.dribblesCompleted})` },
  { key: "fouls", label: "Fls", title: "Fouls", value: (p) => p.fouls },
  { key: "cards", label: "Cards", title: "Yellow/red cards", value: (p) => p.yellowCards + p.redCards * 2, format: (p) => (p.yellowCards || p.redCards ? `${p.yellowCards}Y${p.redCards ? ` ${p.redCards}R` : ""}` : "—") },
  { key: "saves", label: "Sav", title: "Saves (GK)", value: (p) => p.saves },
  { key: "distance", label: "Dist", title: "Distance covered (km)", value: (p) => p.distanceKm, format: (p) => p.distanceKm.toFixed(1) },
];

export function PlayerStatsTable({
  state, players, homeName, awayName,
}: {
  state: MatchState;
  players: Record<string, Player>;
  homeName: string;
  awayName: string;
}) {
  const [side, setSide] = useState<"home" | "away">("home");
  const [sortKey, setSortKey] = useState("rating");
  const setup = side === "home" ? state.home : state.away;
  const sortCol = COLS.find((c) => c.key === sortKey) ?? COLS[0]!;
  const rows = setup.startingXI
    .map((id) => ({ id, player: players[id], ps: state.playerStates[id] }))
    .filter((r) => r.player && r.ps && (r.ps!.minutesPlayed > 0 || r.ps!.onPitch))
    .sort((x, y) => sortCol.value(y.ps!) - sortCol.value(x.ps!));

  return (
    <div data-testid="player-stats">
      <div className="flex items-center gap-1.5 pb-2">
        {(["home", "away"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSide(s)}
            className={`min-h-[36px] max-w-[48%] truncate rounded-card px-3 py-1.5 text-xs font-semibold ${side === s ? "bg-accent-500 text-white" : "bg-navy-800 text-ink-300"}`}
          >
            {s === "home" ? homeName : awayName}
          </button>
        ))}
        <span className="ml-auto text-[10px] text-ink-500">Tap a column to sort</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-[11px] land:text-[10.5px]">
          <thead>
            <tr className="border-b border-navy-700 text-ink-500">
              <th className="sticky left-0 bg-navy-950 px-2 py-1.5 text-left font-semibold">Player</th>
              {COLS.map((c) => (
                <th key={c.key} className="px-1.5 py-1.5 text-right">
                  <button
                    title={c.title}
                    onClick={() => setSortKey(c.key)}
                    className={`font-semibold ${sortKey === c.key ? "text-accent-400" : "text-ink-500"}`}
                  >
                    {c.label}{sortKey === c.key ? " ▾" : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, player, ps }) => (
              <tr key={id} className="border-b border-navy-800/60">
                <td className="sticky left-0 max-w-[130px] truncate bg-navy-950 px-2 py-1.5 text-ink-200">
                  <span className="mr-1 text-[9px] font-bold text-ink-500">{ps!.positionCode}</span>
                  {player!.lastName}
                </td>
                {COLS.map((c) => (
                  <td key={c.key} className={`px-1.5 py-1.5 text-right font-data ${sortKey === c.key ? "font-bold text-ink-100" : "text-ink-300"}`}>
                    {c.format ? c.format(ps!) : Math.round(c.value(ps!))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
