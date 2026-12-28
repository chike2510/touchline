// ============================================================================
// World engine — the "everything else in the world keeps moving" system:
// weekly briefing generation, season-end progression, rivalries, takeovers,
// long-term records and achievements. AI clubs' transfer/tactical decisions
// are orchestrated from here by delegating to the transfer/tactics engines
// per-club, so the user's own club isn't special-cased in the simulation.
// ============================================================================
import type { InboxItem, SaveGameWorld, RivalryRecord, Fixture } from "@/domain/types";
import { nanoid } from "nanoid";
import { computeStandings } from "@/engines/world/standings";
import { generateRoundRobinFixtures, nextSaturday, WEATHER_POOL } from "@/engines/world/newSave";
import { generateCompetitions, europeanQualifiers } from "@/engines/world/competitions";

// Builds the Monday-morning inbox digest: form, injuries, upcoming fixture,
// board mood, and any pending decisions. This is intentionally a pure
// "read the world, write one inbox item" function — richer narrative
// generation (media-engine driven storylines) is layered in separately via
// engines/media/mediaEngine.ts so this stays readable.
export function runWeeklyBriefing(world: SaveGameWorld): void {
  const club = world.clubs[world.userClubId];
  if (!club) return;

  const upcoming = Object.values(world.fixtures)
    .filter(
      (f) =>
        f.status === "scheduled" &&
        (f.homeClubId === club.id || f.awayClubId === club.id) &&
        f.kickoff >= world.currentDate
    )
    .sort((a, b) => (a.kickoff < b.kickoff ? -1 : 1))[0];

  const injuredCount = club.squadIds.filter((id) => world.players[id]?.injuryStatus).length;
  const lowMoraleCount = club.squadIds.filter((id) => (world.players[id]?.morale ?? 100) < 40).length;

  const lines: string[] = [];
  lines.push(`Board confidence stands at ${club.boardConfidence}/100.`);
  lines.push(`Fan sentiment is ${club.fanSentiment.overall}/100 and ${club.fanSentiment.recentTrend}.`);
  if (upcoming) {
    const opponentId = upcoming.homeClubId === club.id ? upcoming.awayClubId : upcoming.homeClubId;
    const opponent = world.clubs[opponentId];
    lines.push(`Next up: ${opponent?.name ?? "TBC"} on ${upcoming.kickoff.slice(0, 10)}.`);
  }
  if (injuredCount > 0) lines.push(`${injuredCount} player(s) currently unavailable through injury.`);
  if (lowMoraleCount > 0) lines.push(`${lowMoraleCount} player(s) showing low morale — worth a squad chat.`);

  const item: InboxItem = {
    id: nanoid(10),
    category: "briefing",
    subject: `Weekly briefing — ${world.currentDate}`,
    body: lines.join(" "),
    date: world.currentDate,
    read: false,
    archived: false,
    priority: "normal",
    actions: [
      { id: "goto-squad", label: "Review squad", kind: "navigate", target: "/squad" },
      { id: "goto-tactics", label: "Set tactics", kind: "navigate", target: "/matchday" },
      { id: "ack", label: "Acknowledge", kind: "acknowledge" },
    ],
  };
  world.inboxItems[item.id] = item;
}

// Season rollover: finalises the table, reports it to the user, resets
// season-long counting stats, and — critically — generates a fresh fixture
// list for the next season. Without this last step the calendar has nothing
// left to advance toward once a season's fixtures are exhausted, which is
// why matches previously stopped appearing after the first season.
//
// Triggering condition: a league has fixtures on record but none left with
// status "scheduled". That's self-guarding — once this function generates
// a new batch of "scheduled" fixtures, the condition is false again until
// *that* season is also fully played out, so it's safe to call this every
// time the calendar advances a day.
//
// Promotion/relegation between divisions and contract-expiry handling are
// still open — see the README's "documented stub" list — but the core loop
// (finish season -> see final table -> play a new season) now works.
export function progressSeasonEnd(world: SaveGameWorld): void {
  // Collect every league whose season just finished (all leagues span the
  // same Aug-May window, so they normally finish in the same week).
  const finished: { leagueId: string; standings: ReturnType<typeof computeStandings> }[] = [];
  for (const league of Object.values(world.leagues)) {
    const leagueFixtures = Object.values(world.fixtures).filter(
      (f) => f.leagueId === league.id && (!league.seasonStart || f.kickoff.slice(0, 10) >= league.seasonStart)
    );
    if (leagueFixtures.length === 0) continue;
    if (leagueFixtures.some((f) => f.status === "scheduled")) continue;
    finished.push({ leagueId: league.id, standings: computeStandings(world, league.id) });
  }
  if (!finished.length) return;

  const tables: Record<string, string[]> = {};
  for (const { leagueId, standings } of finished) {
    tables[leagueId] = standings.map((r) => r.clubId);
    reportSeasonEnd(world, leagueId, standings);
    resetSeasonStats(world, world.leagues[leagueId]!.clubIds);
  }

  // Promotion/relegation where a second division exists (England):
  // top 3 of tier 2 swap with bottom 3 of tier 1, before new fixtures.
  const tier1 = finished.find((f) => world.leagues[f.leagueId]?.tier === 1 && world.leagues[f.leagueId]?.countryCode === "ENG");
  const tier2 = finished.find((f) => world.leagues[f.leagueId]?.tier === 2 && world.leagues[f.leagueId]?.countryCode === "ENG");
  if (tier1 && tier2) {
    const relegated = tier1.standings.slice(-3).map((r) => r.clubId);
    const promoted = tier2.standings.slice(0, 3).map((r) => r.clubId);
    const l1 = world.leagues[tier1.leagueId]!;
    const l2 = world.leagues[tier2.leagueId]!;
    l1.clubIds = [...l1.clubIds.filter((id) => !relegated.includes(id)), ...promoted];
    l2.clubIds = [...l2.clubIds.filter((id) => !promoted.includes(id)), ...relegated];
    for (const id of promoted) world.clubs[id]!.leagueId = l1.id;
    for (const id of relegated) world.clubs[id]!.leagueId = l2.id;
    const names = (ids: string[]) => ids.map((id) => world.clubs[id]?.name).join(", ");
    world.inboxItems[nanoid(10)] = {
      id: nanoid(10), category: "world-news",
      subject: "Promotion and relegation confirmed",
      body: `Promoted to the ${l1.name}: ${names(promoted)}. Relegated to the ${l2.name}: ${names(relegated)}.`,
      date: world.currentDate, read: false, archived: false,
      priority: [...promoted, ...relegated].includes(world.userClubId) ? "urgent" : "normal",
      actions: [{ id: "ack", label: "Acknowledge", kind: "acknowledge" }],
    };
  }

  let newSeasonStart = "";
  for (const { leagueId } of finished) {
    const league = world.leagues[leagueId]!;
    const leagueFixtures = Object.values(world.fixtures).filter((f) => f.leagueId === leagueId);
    newSeasonStart = generateNextSeasonFixtures(world, leagueId, league.clubIds, leagueFixtures);
    league.seasonStart = newSeasonStart;
  }

  // Fresh cups + Europe once every top flight has finished, with
  // qualification from each league's final table.
  const allTopFlightsDone = Object.values(world.leagues)
    .filter((l) => l.tier === 1)
    .every((l) => finished.some((f) => f.leagueId === l.id) ||
      !Object.values(world.fixtures).some((f) => f.leagueId === l.id && f.status === "scheduled" &&
        (!l.seasonStart || f.kickoff.slice(0, 10) >= l.seasonStart)));
  if (allTopFlightsDone && newSeasonStart) {
    generateCompetitions(world, newSeasonStart, europeanQualifiers(world, tables));
  }
}

function reportSeasonEnd(world: SaveGameWorld, leagueId: string, standings: ReturnType<typeof computeStandings>): void {
  const league = world.leagues[leagueId];
  if (!league) return;
  const userRank = standings.findIndex((r) => r.clubId === world.userClubId) + 1;
  const isUserLeague = userRank > 0;
  const champion = world.clubs[standings[0]?.clubId ?? ""];

  const lines: string[] = [];
  lines.push(`${champion?.name ?? "The champions"} are crowned ${league.name} winners.`);
  if (isUserLeague) {
    const row = standings[userRank - 1]!;
    lines.push(`You finished ${userRank}${ordinal(userRank)} with ${row.points} points (${row.won}W ${row.drawn}D ${row.lost}L).`);
  }
  lines.push(`A new season's fixtures have been published.`);

  const item: InboxItem = {
    id: nanoid(10),
    category: "world-news",
    subject: `${league.name} season review`,
    body: lines.join(" "),
    date: world.currentDate,
    read: false,
    archived: false,
    priority: isUserLeague ? "high" : "low",
    actions: [{ id: "ack", label: "Acknowledge", kind: "acknowledge" }],
  };
  world.inboxItems[item.id] = item;
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return s[(v - 20) % 10] ?? s[v] ?? s[0]!;
}

function resetSeasonStats(world: SaveGameWorld, clubIds: string[]): void {
  for (const clubId of clubIds) {
    const club = world.clubs[clubId];
    if (!club) continue;
    for (const playerId of club.squadIds) {
      const player = world.players[playerId];
      if (!player) continue;
      player.seasonStats = {
        appearances: 0, starts: 0, goals: 0, assists: 0, minutesPlayed: 0,
        yellowCards: 0, redCards: 0, averageRating: 0, cleanSheets: 0, motmAwards: 0, shots: 0, shotsOnTarget: 0,
      };
      player.suspension = null; // card counts don't carry across seasons
    }
  }
}

function generateNextSeasonFixtures(
  world: SaveGameWorld, leagueId: string, clubIds: string[], previousFixtures: Fixture[]
): string {
  const lastKickoff = previousFixtures.reduce((max, f) => (f.kickoff > max ? f.kickoff : max), previousFixtures[0]!.kickoff);
  // Every league restarts on the same August Saturday (the one on/after
  // 8 Aug following the season's end) so tables, cups and Europe stay in
  // sync regardless of each league's round spacing.
  const endYear = Number(lastKickoff.slice(0, 4));
  const augustYear = Number(lastKickoff.slice(5, 7)) >= 8 ? endYear + 1 : endYear;
  const newSeasonStart = nextSaturday(`${augustYear}-08-07`);

  const refereeIds = Object.keys(world.referees);
  const rawFixtures = generateRoundRobinFixtures(clubIds, newSeasonStart);
  rawFixtures.forEach((f, i) => {
    const id = nanoid(10);
    world.fixtures[id] = {
      id, leagueId, competitionId: null,
      homeClubId: f.homeClubId, awayClubId: f.awayClubId, kickoff: f.kickoff, round: f.round,
      venueNeutral: false, weather: WEATHER_POOL[i % WEATHER_POOL.length]!,
      refereeId: refereeIds.length > 0 ? refereeIds[i % refereeIds.length]! : "fallback",
      status: "scheduled", result: null,
    };
  });
  return newSeasonStart;
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Rivalry intensity grows from derby fixtures, controversial incidents
// (media stories tagged with both clubs), and proximity. Call after each
// completed fixture between two clubs.
export function bumpRivalry(world: SaveGameWorld, clubAId: string, clubBId: string, delta: number, note?: string): void {
  const key = [clubAId, clubBId].sort().join("::");
  let rivalry = world.rivalries[key];
  if (!rivalry) {
    rivalry = {
      clubAId,
      clubBId,
      intensity: 0,
      historyNotes: [],
      headToHead: { clubAWins: 0, clubBWins: 0, draws: 0 },
    };
    world.rivalries[key] = rivalry;
  }
  rivalry.intensity = Math.max(0, Math.min(100, rivalry.intensity + delta));
  if (note) rivalry.historyNotes.push(note);
}

// Ownership change: resets finance ceilings/investment cap, nudges culture
// and fan sentiment (takeovers are rarely neutral news).
export function applyTakeover(world: SaveGameWorld, clubId: string, newInvestmentCap: number): void {
  const club = world.clubs[clubId];
  if (!club) return;
  club.finance.ownerInvestmentCap = newInvestmentCap;
  club.finance.lastTakeoverDate = world.currentDate;
  club.fanSentiment.recentTrend = newInvestmentCap > club.finance.transferBudget ? "rising" : "stable";

  const item: InboxItem = {
    id: nanoid(10),
    category: "world-news",
    subject: `${club.name} completes ownership change`,
    body: `New investment ceiling reported at roughly ${newInvestmentCap.toLocaleString()}.`,
    date: world.currentDate,
    read: false,
    archived: false,
    priority: club.id === world.userClubId ? "high" : "low",
    actions: [{ id: "ack", label: "Acknowledge", kind: "acknowledge" }],
  };
  world.inboxItems[item.id] = item;
}
