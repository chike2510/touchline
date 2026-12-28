// ============================================================================
// Bridges transient match-worker state (matchTypes.ts) back into persisted
// save data (domain/types.ts) once a match reaches "finished". Kept as its
// own module so matchEngine.ts stays focused on the tick simulation itself.
// ============================================================================
import type { Fixture, MatchResult, SaveGameWorld } from "@/domain/types";
import type { MatchState } from "./matchTypes";

export function buildMatchResultFromState(state: MatchState, fixture: Fixture, attendance: number): MatchResult {
  const scorers = state.events
    .filter((e) => e.type === "goal" && e.playerId)
    .map((e) => ({
      playerId: e.playerId!,
      clubId: e.clubId!,
      minute: e.minute,
      // The engine doesn't yet tag *which* open-play/set-piece path produced
      // each goal event distinctly enough to classify reliably here, so this
      // defaults to "open-play". Wiring a `source` field onto MatchEvent in
      // matchTypes.ts is the cleanest way to make this exact.
      type: "open-play" as const,
    }));

  const cards = state.events
    .filter((e) => (e.type === "yellow-card" || e.type === "red-card" || e.type === "second-yellow") && e.playerId)
    .map((e) => ({
      playerId: e.playerId!,
      clubId: e.clubId!,
      minute: e.minute,
      type: (e.type === "yellow-card" ? "yellow" : e.type === "red-card" ? "red" : "second-yellow") as
        | "yellow"
        | "red"
        | "second-yellow",
    }));

  const playerRatings: Record<string, number> = {};
  let motmPlayerId: string | null = null;
  let bestRating = -Infinity;
  for (const ps of Object.values(state.playerStates)) {
    playerRatings[ps.playerId] = Math.round(ps.rating * 10) / 10;
    if (ps.rating > bestRating) {
      bestRating = ps.rating;
      motmPlayerId = ps.playerId;
    }
  }

  const totalTicks = state.possessionHomeTicks + state.possessionAwayTicks;
  const possessionHome = totalTicks > 0 ? Math.round((state.possessionHomeTicks / totalTicks) * 100) : 50;

  return {
    homeGoals: state.homeGoals,
    awayGoals: state.awayGoals,
    homeXg: Math.round(state.homeXg * 100) / 100,
    awayXg: Math.round(state.awayXg * 100) / 100,
    scorers,
    cards,
    motmPlayerId,
    playerRatings,
    possessionHome,
    attendance,
    stats: {
      shotsHome: state.shotsHome, shotsAway: state.shotsAway,
      shotsOnTargetHome: state.shotsOnTargetHome, shotsOnTargetAway: state.shotsOnTargetAway,
      cornersHome: state.cornersHome, cornersAway: state.cornersAway,
      foulsHome: state.foulsHome, foulsAway: state.foulsAway,
      expectedThreatHome: Math.round(state.homeXt * 100) / 100,
      expectedThreatAway: Math.round(state.awayXt * 100) / 100,
      passAccuracyHome: state.passesHome > 0 ? Math.round((state.passesCompletedHome / state.passesHome) * 100) : 0,
      passAccuracyAway: state.passesAway > 0 ? Math.round((state.passesCompletedAway / state.passesAway) * 100) : 0,
      passesHome: state.passesHome, passesAway: state.passesAway,
      bigChancesHome: state.stats.home.bigChances, bigChancesAway: state.stats.away.bigChances,
      freeKicksHome: state.stats.home.freeKicks, freeKicksAway: state.stats.away.freeKicks,
      offsidesHome: state.stats.home.offsides, offsidesAway: state.stats.away.offsides,
      tacklesHome: state.stats.home.tackles, tacklesAway: state.stats.away.tackles,
      tacklesWonHome: state.stats.home.tacklesWon, tacklesWonAway: state.stats.away.tacklesWon,
      interceptionsHome: state.stats.home.interceptions, interceptionsAway: state.stats.away.interceptions,
      clearancesHome: state.stats.home.clearances, clearancesAway: state.stats.away.clearances,
      blocksHome: state.stats.home.blocks, blocksAway: state.stats.away.blocks,
      savesHome: state.stats.home.saves, savesAway: state.stats.away.saves,
      crossesHome: state.stats.home.crosses, crossesAway: state.stats.away.crosses,
      crossesCompletedHome: state.stats.home.crossesCompleted, crossesCompletedAway: state.stats.away.crossesCompleted,
      longBallsHome: state.stats.home.longBalls, longBallsAway: state.stats.away.longBalls,
      finalThirdEntriesHome: state.stats.home.finalThirdEntries, finalThirdEntriesAway: state.stats.away.finalThirdEntries,
      boxTouchesHome: state.stats.home.boxTouches, boxTouchesAway: state.stats.away.boxTouches,
      dribblesHome: state.stats.home.dribbles, dribblesAway: state.stats.away.dribbles,
      dribblesCompletedHome: state.stats.home.dribblesCompleted, dribblesCompletedAway: state.stats.away.dribblesCompleted,
      duelsWonPctHome: state.stats.home.duelsTotal ? Math.round((state.stats.home.duelsWon / state.stats.home.duelsTotal) * 100) : 0,
      duelsWonPctAway: state.stats.away.duelsTotal ? Math.round((state.stats.away.duelsWon / state.stats.away.duelsTotal) * 100) : 0,
      aerialWonPctHome: state.stats.home.aerialTotal ? Math.round((state.stats.home.aerialWon / state.stats.home.aerialTotal) * 100) : 0,
      aerialWonPctAway: state.stats.away.aerialTotal ? Math.round((state.stats.away.aerialWon / state.stats.away.aerialTotal) * 100) : 0,
      errorsLeadingToShotHome: state.stats.home.errorsLeadingToShot, errorsLeadingToShotAway: state.stats.away.errorsLeadingToShot,
      yellowsHome: state.stats.home.yellows, yellowsAway: state.stats.away.yellows,
      redsHome: state.stats.home.reds, redsAway: state.stats.away.reds,
    },
  };
}

// Writes the match's effect on every involved player back into the
// persisted world: fatigue carries over, form nudges toward the match
// rating, and season-long counting stats increment. Call once, right after
// buildMatchResultFromState, before advancing the calendar phase.
export function applyMatchStateToPlayers(world: SaveGameWorld, state: MatchState): void {
  for (const ps of Object.values(state.playerStates)) {
    const player = world.players[ps.playerId];
    if (!player) continue;

    player.fatigue = Math.max(0, Math.min(100, ps.fatigue));
    player.seasonStats.appearances += 1;
    if (ps.minutesPlayed >= 60) player.seasonStats.starts += 1;
    player.seasonStats.minutesPlayed += ps.minutesPlayed;
    player.seasonStats.goals += ps.goals;
    player.seasonStats.assists += ps.assists;
    player.seasonStats.yellowCards += ps.yellowCards;
    player.seasonStats.redCards += ps.redCards;
    player.seasonStats.shots += ps.shots;
    player.seasonStats.shotsOnTarget += ps.shotsOnTarget;
    player.seasonStats.xg = (player.seasonStats.xg ?? 0) + ps.xg;
    player.seasonStats.passes = (player.seasonStats.passes ?? 0) + ps.passes;
    player.seasonStats.keyPasses = (player.seasonStats.keyPasses ?? 0) + ps.keyPasses;
    player.seasonStats.tackles = (player.seasonStats.tackles ?? 0) + ps.tackles;
    player.seasonStats.interceptions = (player.seasonStats.interceptions ?? 0) + ps.interceptions;
    player.seasonStats.clearances = (player.seasonStats.clearances ?? 0) + ps.clearances;
    player.seasonStats.dribbles = (player.seasonStats.dribbles ?? 0) + ps.dribbles;
    player.seasonStats.duelsWon = (player.seasonStats.duelsWon ?? 0) + ps.duelsWon;
    player.seasonStats.saves = (player.seasonStats.saves ?? 0) + ps.saves;
    player.seasonStats.distanceKm = (player.seasonStats.distanceKm ?? 0) + ps.distanceKm;

    const priorApps = player.seasonStats.appearances;
    player.seasonStats.averageRating =
      (player.seasonStats.averageRating * (priorApps - 1) + ps.rating) / priorApps;

    // Form drifts toward how they played tonight, clamped to the -5..+5 range.
    const ratingDelta = ps.rating - 6.5; // 6.5 treated as a "solid average" baseline
    player.form = Math.max(-5, Math.min(5, player.form + ratingDelta * 0.4));
  }
}
