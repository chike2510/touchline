"use client";
import type { MatchState } from "@/engines/match/matchTypes";
import { TeamStatsPanel } from "./TeamStatsPanel";
import { PlayerStatsTable } from "./PlayerStatsTable";
import type { Player } from "@/domain/types";

function SplitBar({ label, homePct }: { label: string; homePct: number }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-xs text-ink-500">
        <span>{Math.round(homePct)}%</span>
        <span>{label}</span>
        <span>{Math.round(100 - homePct)}%</span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-navy-700">
        <div className="tl-bar h-full bg-accent-500" style={{ width: `${homePct}%` }} />
        <div className="tl-bar h-full bg-pulse-500" style={{ width: `${100 - homePct}%` }} />
      </div>
    </div>
  );
}

export function MatchAnalyticsPanel({
  state, players, homeClub, awayClub,
}: {
  state: MatchState;
  players: Record<string, Player>;
  homeClub?: { shortName: string }; awayClub?: { shortName: string };
}) {
  const totalPoss = state.possessionHomeTicks + state.possessionAwayTicks;
  const possHome = totalPoss > 0 ? Math.round((state.possessionHomeTicks / totalPoss) * 100) : 50;
  const momentumHomePct = 50 + state.momentum / 2;

  const staminaFor = (setup: "home" | "away") => {
    const xi = setup === "home" ? state.home.startingXI : state.away.startingXI;
    const onPitch = xi.map((id) => state.playerStates[id]).filter((p) => p?.onPitch);
    if (onPitch.length === 0) return 100;
    return onPitch.reduce((acc, p) => acc + (100 - (p?.fatigue ?? 0)), 0) / onPitch.length;
  };

  const topRatings = (setup: "home" | "away") => {
    const xi = setup === "home" ? state.home.startingXI : state.away.startingXI;
    return xi
      .map((id) => ({ id, ps: state.playerStates[id], player: players[id] }))
      .filter((r) => r.ps && r.player)
      .sort((a, b) => (b.ps!.rating - a.ps!.rating))
      .slice(0, 3);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs text-ink-500">
        <span>{homeClub?.shortName ?? "Home"}</span>
        <span>Live analytics</span>
        <span>{awayClub?.shortName ?? "Away"}</span>
      </div>

      <SplitBar label="Possession" homePct={possHome} />
      <SplitBar label="Momentum" homePct={Math.max(0, Math.min(100, momentumHomePct))} />

      <div className="flex items-center justify-between rounded-card border border-navy-700 px-2.5 py-1.5 text-xs">
        <span className="font-data text-ink-100">{Math.round(staminaFor("home"))}%</span>
        <span className="text-ink-500">Squad stamina</span>
        <span className="font-data text-ink-100">{Math.round(staminaFor("away"))}%</span>
      </div>

      <TeamStatsPanel state={state} homeName={homeClub?.shortName ?? "Home"} awayName={awayClub?.shortName ?? "Away"} />
      <div>
        <p className="pb-1 pt-1 text-[10px] font-bold uppercase tracking-widest text-ink-500">Player statistics</p>
        <PlayerStatsTable state={state} players={players} homeName={homeClub?.shortName ?? "Home"} awayName={awayClub?.shortName ?? "Away"} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        {(["home", "away"] as const).map((side) => (
          <div key={side} className="flex flex-col gap-1 rounded-card border border-navy-700 p-2">
            <p className="text-[11px] text-ink-500">{side === "home" ? (homeClub?.shortName ?? "Home") : (awayClub?.shortName ?? "Away")} — top ratings</p>
            {topRatings(side).map((r) => (
              <div key={r.id} className="flex items-center justify-between text-xs">
                <span className="truncate text-ink-200">{r.player!.lastName}</span>
                <span className="font-data text-ink-100">{r.ps!.rating.toFixed(1)}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
