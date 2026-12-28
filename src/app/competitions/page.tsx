"use client";
import { useMemo, useState } from "react";
import { Trophy, Sparkles } from "lucide-react";
import { useGameStore } from "@/state/gameStore";
import { ClubCrest } from "@/components/ui/ClubCrest";
import { computeStandings } from "@/engines/world/standings";
import { leaguePhaseTable } from "@/engines/world/competitions";
import type { Competition, Fixture } from "@/domain/types";

function SectionCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="glass-panel flex flex-col gap-2 rounded-card p-4">
      <div>
        <p className="text-sm font-bold text-ink-100">{title}</p>
        {subtitle && <p className="text-xs text-ink-500">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return s[(v - 20) % 10] ?? s[v] ?? s[0]!;
}

export default function CompetitionsPage() {
  const world = useGameStore((s) => s.world);
  const club = world?.clubs[world.userClubId];
  const [tableLeagueId, setTableLeagueId] = useState<string | null>(null);
  const league = world ? world.leagues[tableLeagueId ?? club?.leagueId ?? ""] : undefined;
  const standings = useMemo(() => (world && league ? computeStandings(world, league.id) : []), [world, league]);
  const allLeagues = useMemo(
    () => (world ? Object.values(world.leagues).sort((a, b) => a.tier - b.tier || b.reputation - a.reputation) : []),
    [world]
  );
  const competitions = useMemo(
    () => (world ? Object.values(world.competitions ?? {}) : []),
    [world]
  );
  const [activeId, setActiveId] = useState<string | null>(null);

  if (!world || !club || !league) return <p className="px-4 py-6 text-sm text-ink-500">No save loaded.</p>;
  const userRank = standings.findIndex((r) => r.clubId === club.id) + 1;
  const seasonStarted = standings.some((r) => r.played > 0);
  const active = competitions.find((c) => c.id === activeId) ?? competitions[0];

  return (
    <div className="flex flex-col gap-3 py-3 land:gap-2 land:py-1">
      <h1 className="font-display text-2xl text-ink-100">Competitions</h1>

      <div className="flex flex-wrap gap-1.5">
        {allLeagues.map((l) => (
          <button
            key={l.id}
            onClick={() => setTableLeagueId(l.id)}
            className={`rounded-card px-3 py-2 text-xs font-semibold transition-colors ${
              league.id === l.id ? "bg-accent-500 text-white" : "bg-navy-800 text-ink-300 hover:bg-navy-700"
            }`}
          >
            {l.name}
          </button>
        ))}
      </div>
      <SectionCard title={league.name} subtitle={league.id === club.leagueId
        ? (seasonStarted ? `Currently ${userRank}${ordinal(userRank)} of ${standings.length}` : `${userRank}${ordinal(userRank)} of ${standings.length} — alphabetical until the season starts`)
        : `${standings.length} clubs${seasonStarted ? "" : " — alphabetical until the season starts"}`}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-navy-600 text-left text-xs text-ink-500">
              <th className="py-1.5">#</th><th className="py-1.5">Club</th>
              <th className="py-1.5 text-right">P</th><th className="py-1.5 text-right">W</th>
              <th className="py-1.5 text-right">D</th><th className="py-1.5 text-right">L</th>
              <th className="py-1.5 text-right">GD</th><th className="py-1.5 text-right">Pts</th>
            </tr>
          </thead>
          <tbody>
            {standings.map((row, i) => {
              const rowClub = world.clubs[row.clubId];
              const isUser = row.clubId === club.id;
              return (
                <tr key={row.clubId} className={`border-b border-navy-700 last:border-0 ${isUser ? "bg-accent-500/10 text-ink-100" : "text-ink-300"}`}>
                  <td className="py-1 font-data text-xs">{i + 1}</td>
                  <td className="py-1">
                    <div className="flex items-center gap-1.5">
                      <ClubCrest clubId={rowClub?.id} abbreviation={rowClub?.abbreviation} color={rowClub?.colors.primary} size={16} />
                      <span className="truncate text-xs">{rowClub?.name ?? "?"}</span>
                    </div>
                  </td>
                  <td className="py-1 text-right font-data text-xs">{row.played}</td>
                  <td className="py-1 text-right font-data text-xs">{row.won}</td>
                  <td className="py-1 text-right font-data text-xs">{row.drawn}</td>
                  <td className="py-1 text-right font-data text-xs">{row.lost}</td>
                  <td className="py-1 text-right font-data text-xs">{row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}</td>
                  <td className="py-1 text-right font-data text-xs font-semibold">{row.points}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </SectionCard>

      {competitions.length > 0 && (
        <>
          <div className="flex flex-wrap gap-1.5">
            {competitions.map((c) => (
              <button
                key={c.id}
                onClick={() => setActiveId(c.id)}
                className={`flex items-center gap-1.5 rounded-card px-3 py-2 text-xs font-semibold transition-colors ${
                  active?.id === c.id ? "bg-accent-500 text-white" : "bg-navy-800 text-ink-300 hover:bg-navy-700"
                }`}
              >
                <Trophy size={13} aria-hidden />
                {c.name}
                {c.status === "completed" && c.winnerClubId
                  ? <span className="opacity-80">· {world.clubs[c.winnerClubId]?.shortName}</span>
                  : <span className="opacity-80">· {c.currentRound}</span>}
              </button>
            ))}
          </div>
          {active && <CompetitionDetail competition={active} />}
        </>
      )}
    </div>
  );
}

function CompetitionDetail({ competition }: { competition: Competition }) {
  const world = useGameStore((s) => s.world)!;
  const rounds = competition.rounds ?? [];
  const latestDraw = [...rounds].reverse().find((r) => r.fixtureIds.length > 0);
  const isEurope = competition.kind === "champions-league" || competition.kind === "europa-league";
  const table = isEurope ? leaguePhaseTable(world, competition) : [];
  const tableStarted = table.some((r) => r.played > 0);
  const userIn = competition.participatingClubIds.includes(world.userClubId);
  const winner = competition.winnerClubId ? world.clubs[competition.winnerClubId] : null;

  return (
    <div className="flex flex-col gap-3">
      <SectionCard
        title={competition.name}
        subtitle={
          winner
            ? `Winners: ${winner.name} · prize £${(competition.prizeMoneyWinner ?? 0).toLocaleString()}`
            : `${competition.participatingClubIds.length} clubs · ${competition.currentRound}${userIn ? " · you're in it" : " · you didn't qualify"} · winners prize £${(competition.prizeMoneyWinner ?? 0).toLocaleString()}`
        }
      >
        {latestDraw && competition.status !== "completed" && (
          <div className="rounded-card border border-accent-500/30 bg-accent-500/5 p-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-accent-400">
              <Sparkles size={13} aria-hidden /> Latest draw — {latestDraw.name} · {latestDraw.date}
            </p>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {latestDraw.fixtureIds.map((id, i) => {
                const fx = world.fixtures[id];
                if (!fx) return null;
                return (
                  <div
                    key={id}
                    className="animate-[fadeSlideIn_0.5s_ease_both] rounded-card bg-navy-900 px-2.5 py-1.5 text-xs text-ink-200"
                    style={{ animationDelay: `${i * 90}ms` }}
                  >
                    <FixtureLine fixture={fx} />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isEurope && (
          <div>
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-ink-500">
              League phase — top 8 reach the quarter-finals
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-navy-600 text-left text-xs text-ink-500">
                  <th className="py-1.5">#</th><th className="py-1.5">Club</th>
                  <th className="py-1.5 text-right">P</th><th className="py-1.5 text-right">W</th>
                  <th className="py-1.5 text-right">D</th><th className="py-1.5 text-right">L</th>
                  <th className="py-1.5 text-right">GD</th><th className="py-1.5 text-right">Pts</th>
                </tr>
              </thead>
              <tbody>
                {table.map((row, i) => {
                  const rowClub = world.clubs[row.clubId];
                  const isUser = row.clubId === world.userClubId;
                  return (
                    <tr key={row.clubId} className={`border-b border-navy-700 last:border-0 ${isUser ? "bg-accent-500/10 text-ink-100" : "text-ink-300"} ${tableStarted && i < 8 ? "" : tableStarted ? "opacity-60" : ""}`}>
                      <td className="py-1 font-data text-xs">{i + 1}</td>
                      <td className="py-1">
                        <div className="flex items-center gap-1.5">
                          <ClubCrest clubId={rowClub?.id} abbreviation={rowClub?.abbreviation} color={rowClub?.colors.primary} size={16} />
                          <span className="truncate text-xs">{rowClub?.name ?? "?"}</span>
                          {tableStarted && i < 8 && <span className="rounded bg-positive-500/20 px-1 text-[9px] font-bold text-positive-500">QF</span>}
                        </div>
                      </td>
                      <td className="py-1 text-right font-data text-xs">{row.played}</td>
                      <td className="py-1 text-right font-data text-xs">{row.won}</td>
                      <td className="py-1 text-right font-data text-xs">{row.drawn}</td>
                      <td className="py-1 text-right font-data text-xs">{row.lost}</td>
                      <td className="py-1 text-right font-data text-xs">{row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference}</td>
                      <td className="py-1 text-right font-data text-xs font-semibold">{row.points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {[...rounds].reverse().map((round) => (
        <SectionCard key={round.name + round.date} title={`${competition.name} — ${round.name}`} subtitle={round.date}>
          <div className="flex flex-col gap-1">
            {round.fixtureIds.map((id) => {
              const fx = world.fixtures[id];
              if (!fx) return null;
              const isUserTie = fx.homeClubId === world.userClubId || fx.awayClubId === world.userClubId;
              return (
                <div key={id} className={`rounded-card px-2.5 py-1.5 text-xs ${isUserTie ? "bg-accent-500/10 text-ink-100" : "bg-navy-900 text-ink-300"}`}>
                  <FixtureLine fixture={fx} />
                </div>
              );
            })}
          </div>
        </SectionCard>
      ))}
    </div>
  );
}

function FixtureLine({ fixture }: { fixture: Fixture }) {
  const world = useGameStore((s) => s.world)!;
  const home = world.clubs[fixture.homeClubId];
  const away = world.clubs[fixture.awayClubId];
  const r = fixture.result;
  return (
    <span className="flex items-center gap-1.5">
      <ClubCrest clubId={home?.id} abbreviation={home?.abbreviation} color={home?.colors.primary} size={14} />
      <span className="min-w-0 flex-1 truncate text-right">{home?.shortName ?? "?"}</span>
      <span className="shrink-0 rounded bg-navy-800 px-1.5 py-0.5 font-data font-bold">
        {r ? `${r.homeGoals}–${r.awayGoals}` : "v"}
      </span>
      <span className="min-w-0 flex-1 truncate">{away?.shortName ?? "?"}</span>
      <ClubCrest clubId={away?.id} abbreviation={away?.abbreviation} color={away?.colors.primary} size={14} />
      {r?.decidedBy === "penalties" && r.penaltyScore && (
        <span className="shrink-0 text-[10px] text-ink-500">
          pens {r.penaltyScore.home}–{r.penaltyScore.away}
        </span>
      )}
      {fixture.venueNeutral && <span className="shrink-0 text-[10px] text-ink-500">neutral</span>}
    </span>
  );
}
