"use client";
import type { MatchState } from "@/engines/match/matchTypes";

type Row = { label: string; home: number; away: number; format?: (n: number, side: "home" | "away") => string; invert?: boolean };

function StatRow({ row }: { row: Row }) {
  const fmt = row.format ?? ((n: number) => String(Math.round(n)));
  const total = row.home + row.away;
  const homePct = total > 0 ? (row.home / total) * 100 : 50;
  const homeBetter = row.invert ? row.home < row.away : row.home > row.away;
  const awayBetter = row.invert ? row.away < row.home : row.away > row.home;
  return (
    <div className="py-1">
      <div className="flex items-baseline justify-between gap-2 text-[12px] land:text-[11px]">
        <span className={`w-14 text-right font-data font-semibold ${homeBetter ? "text-ink-100" : "text-ink-400"}`}>{fmt(row.home, "home")}</span>
        <span className="flex-1 text-center text-ink-500">{row.label}</span>
        <span className={`w-14 font-data font-semibold ${awayBetter ? "text-ink-100" : "text-ink-400"}`}>{fmt(row.away, "away")}</span>
      </div>
      <div className="mx-auto mt-0.5 flex h-1 w-full max-w-[420px] overflow-hidden rounded-full bg-navy-700">
        <div className="h-full bg-accent-500 transition-all duration-500" style={{ width: `${homePct}%` }} />
        <div className="h-full flex-1 bg-pulse-500/70 transition-all duration-500" />
      </div>
    </div>
  );
}

export function TeamStatsPanel({
  state, homeName, awayName,
}: { state: MatchState; homeName: string; awayName: string }) {
  const h = state.stats.home;
  const a = state.stats.away;
  const possTotal = Math.max(1, state.possessionHomeTicks + state.possessionAwayTicks);
  const possHome = Math.round((state.possessionHomeTicks / possTotal) * 100);
  const acc = (completed: number, attempted: number) => (attempted ? Math.round((completed / attempted) * 100) : 0);
  const pct = (won: number, total: number) => (total ? Math.round((won / total) * 100) : 0);
  const one = (n: number) => n.toFixed(2);
  const pair = (x: number, y: number) => `${Math.round(x)}/${Math.round(y)}`;

  const groups: { title: string; rows: Row[] }[] = [
    {
      title: "Attacking",
      rows: [
        { label: "Possession %", home: possHome, away: 100 - possHome },
        { label: "Expected goals (xG)", home: state.homeXg, away: state.awayXg, format: one },
        { label: "Expected threat (xT)", home: state.homeXt, away: state.awayXt, format: one },
        { label: "Shots", home: state.shotsHome, away: state.shotsAway },
        { label: "Shots on target", home: state.shotsOnTargetHome, away: state.shotsOnTargetAway },
        { label: "Big chances", home: h.bigChances, away: a.bigChances },
        { label: "Corners", home: state.cornersHome, away: state.cornersAway },
        { label: "Final-third entries", home: h.finalThirdEntries, away: a.finalThirdEntries },
        { label: "Touches in opp. box", home: h.boxTouches, away: a.boxTouches },
        { label: "Offsides", home: h.offsides, away: a.offsides, invert: true },
      ],
    },
    {
      title: "Passing",
      rows: [
        { label: "Passes attempted", home: state.passesHome, away: state.passesAway },
        { label: "Passes completed", home: state.passesCompletedHome, away: state.passesCompletedAway },
        { label: "Pass accuracy %", home: acc(state.passesCompletedHome, state.passesHome), away: acc(state.passesCompletedAway, state.passesAway) },
        { label: "Crosses (completed)", home: h.crosses, away: a.crosses, format: (n, side) => pair(n, side === "home" ? h.crossesCompleted : a.crossesCompleted) },
        { label: "Long balls", home: h.longBalls, away: a.longBalls },
        { label: "Dribbles (completed)", home: h.dribbles, away: a.dribbles, format: (n, side) => pair(n, side === "home" ? h.dribblesCompleted : a.dribblesCompleted) },
      ],
    },
    {
      title: "Defending",
      rows: [
        { label: "Tackles (won)", home: h.tackles, away: a.tackles, format: (n, side) => pair(n, side === "home" ? h.tacklesWon : a.tacklesWon) },
        { label: "Interceptions", home: h.interceptions, away: a.interceptions },
        { label: "Clearances", home: h.clearances, away: a.clearances },
        { label: "Blocks", home: h.blocks, away: a.blocks },
        { label: "Saves", home: h.saves, away: a.saves },
        { label: "Duels won %", home: pct(h.duelsWon, h.duelsTotal), away: pct(a.duelsWon, a.duelsTotal) },
        { label: "Aerial duels won %", home: pct(h.aerialWon, h.aerialTotal), away: pct(a.aerialWon, a.aerialTotal) },
        { label: "Errors leading to shot", home: h.errorsLeadingToShot, away: a.errorsLeadingToShot, invert: true },
      ],
    },
    {
      title: "Discipline",
      rows: [
        { label: "Fouls", home: state.foulsHome, away: state.foulsAway, invert: true },
        { label: "Free kicks won", home: h.freeKicks, away: a.freeKicks },
        { label: "Yellow cards", home: h.yellows, away: a.yellows, invert: true },
        { label: "Red cards", home: h.reds, away: a.reds, invert: true },
      ],
    },
  ];

  return (
    <div data-testid="team-stats">
      <div className="flex items-center justify-between gap-2 pb-1 text-[11px] font-bold uppercase tracking-wide">
        <span className="max-w-[40%] truncate text-accent-400">{homeName}</span>
        <span className="max-w-[40%] truncate text-right text-pulse-400">{awayName}</span>
      </div>
      <div className="grid grid-cols-1 gap-x-6 md:grid-cols-2 land:grid-cols-2">
        {groups.map((g) => (
          <div key={g.title} className="pb-2">
            <p className="border-b border-navy-700 pb-1 pt-2 text-[10px] font-bold uppercase tracking-widest text-ink-500">{g.title}</p>
            {g.rows.map((r) => <StatRow key={r.label} row={r} />)}
          </div>
        ))}
      </div>
    </div>
  );
}
