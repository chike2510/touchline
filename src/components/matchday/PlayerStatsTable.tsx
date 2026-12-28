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
  { key: "minutes", label: "Min", title: "Minutes played", value: (p) => p.minutesPlayed },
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
  state, players, homeName, awayName, motmPlayerId, defaultSide = "home",
}: {
  state: MatchState;
  players: Record<string, Player>;
  homeName: string;
  awayName: string;
  motmPlayerId?: string | null;
  defaultSide?: "home" | "away";
}) {
  const [side, setSide] = useState<"home" | "away">(defaultSide);
  const [sortKey, setSortKey] = useState("rating");
  const [sortAsc, setSortAsc] = useState(false);
  const setup = side === "home" ? state.home : state.away;
  const sortCol = COLS.find((c) => c.key === sortKey) ?? COLS[1]!;
  // Everyone who got on the pitch for this club — starters, subs who came
  // on, and players subbed off (startingXI alone loses the last group).
  const rows = Object.values(state.playerStates)
    .filter((ps) => ps.clubId === setup.clubId && (ps.minutesPlayed > 0 || ps.onPitch))
    .map((ps) => ({ id: ps.playerId, player: players[ps.playerId], ps }))
    .filter((r) => r.player)
    .sort((x, y) => (sortAsc ? 1 : -1) * (sortCol.value(x.ps) - sortCol.value(y.ps)));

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
        <table className="tl-player-stats w-full min-w-[680px] border-collapse text-[11px] land:text-[10.5px]">
          <thead>
            <tr className="border-b border-navy-700 text-ink-500">
              <th className="sticky left-0 z-10 bg-navy-950 px-2 py-1.5 text-left font-semibold">Player</th>
              <th className="px-1.5 py-1.5 text-left font-semibold" title="Position">Pos</th>
              {COLS.map((c) => (
                <th key={c.key} className="px-1.5 py-1.5 text-right">
                  <button
                    title={c.title}
                    onClick={() => { if (sortKey === c.key) setSortAsc((v) => !v); else { setSortKey(c.key); setSortAsc(false); } }}
                    className={`font-semibold ${sortKey === c.key ? "text-accent-400" : "text-ink-500"}`}
                  >
                    {c.label}{sortKey === c.key ? (sortAsc ? " ▴" : " ▾") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, player, ps }) => {
              const isMotm = !!motmPlayerId && id === motmPlayerId;
              return (
              <tr key={id} className={`border-b border-navy-800/60 ${isMotm ? "bg-pulse-500/10" : ""}`}>
                <td className={`sticky left-0 z-10 max-w-[150px] truncate px-2 py-1.5 ${isMotm ? "bg-[#1B1430] font-semibold text-ink-100" : "bg-navy-950 text-ink-200"}`}>
                  {isMotm && <span className="mr-1 rounded bg-pulse-500/25 px-1 py-px text-[8.5px] font-bold text-pulse-400">MOTM</span>}
                  {player!.lastName}
                </td>
                <td className="whitespace-nowrap px-1.5 py-1.5 text-left text-[10px] font-bold text-ink-500">{ps.positionCode}</td>
                {COLS.map((c) => (
                  <td key={c.key} className={`whitespace-nowrap px-1.5 py-1.5 text-right font-data ${c.key === "rating" ? (ps.rating >= 7.5 ? "font-bold text-positive-500" : ps.rating < 5.5 ? "font-bold text-danger-500" : "font-bold text-ink-100") : sortKey === c.key ? "font-bold text-ink-100" : "text-ink-300"}`}>
                    {c.format ? c.format(ps) : Math.round(c.value(ps))}
                  </td>
                ))}
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
