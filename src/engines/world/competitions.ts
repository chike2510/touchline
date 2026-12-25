// ============================================================================
// Competitions — FA Cup, League Cup, Champions League, Europa League.
//
// Domestic cups: all 44 league clubs enter. The 20 strongest get a bye
// through round 1 (12 ties among the other 24) to land on a clean 32-team
// bracket, then straight knockout. Draws are made when the previous round
// completes; ties level after 90 minutes go to penalties.
//
// Europe: 16-team league phase (each club plays 6 distinct opponents),
// top 8 into seeded quarter-finals (1v8, 2v7…), then semis and a neutral-
// venue final. English qualifiers are the top 4 (UCL) and next 4 (UEL)
// Premier League clubs; the rest of the field is generated European clubs
// (the seed database only contains English leagues), created once and
// reused every season. First-season qualification is by squad strength;
// after that it follows the final league table.
//
// Scheduling: league fixtures are Saturdays, so cups sit midweek
// (EFL/FA Wednesdays, UCL Tuesdays, UEL Thursdays) and never clash with
// league dates. Sim-to-match lands on cup ties exactly like league games.
// ============================================================================
import { nanoid } from "nanoid";
import type {
  Club, Competition, Fixture, ID, InboxItem, Player, SaveGameWorld,
} from "@/domain/types";
import { generateProceduralPlayer } from "@/engines/youth/generator";
import { clubFinanceSeed, topXiAverageAbility, wageForAbility } from "@/engines/finance/economy";
import { simulateFixtureInstantly } from "./simulateFixture";
const WEATHER_POOL = ["clear", "overcast", "rain", "windy", "cold"] as const;

type Kind = NonNullable<Competition["kind"]>;

interface CompConfig {
  kind: Kind;
  name: string;
  type: Competition["type"];
  format: Competition["format"];
  prizeMoneyWinner: number;
  // Knockout rounds: [round name, days after season-start Saturday]
  knockoutRounds: [string, number][];
  leaguePhaseDays?: number[]; // Europe only: 6 matchday offsets
}

const CONFIGS: CompConfig[] = [
  {
    kind: "league-cup", name: "League Cup", type: "domestic-cup", format: "knockout",
    prizeMoneyWinner: 1_000_000,
    knockoutRounds: [
      ["Round 1", 18], ["Round 2", 46], ["Round 3", 74],
      ["Quarter-Final", 109], ["Semi-Final", 151], ["Final", 193],
    ],
  },
  {
    kind: "fa-cup", name: "FA Cup", type: "domestic-cup", format: "knockout",
    prizeMoneyWinner: 2_000_000,
    knockoutRounds: [
      ["Round 1", 144], ["Round 2", 165], ["Round 3", 186],
      ["Quarter-Final", 207], ["Semi-Final", 228], ["Final", 249],
    ],
  },
  {
    kind: "champions-league", name: "Champions League", type: "continental-cup", format: "group-knockout",
    prizeMoneyWinner: 25_000_000,
    leaguePhaseDays: [31, 52, 73, 101, 115, 157],
    knockoutRounds: [["Quarter-Final", 213], ["Semi-Final", 241], ["Final", 255]],
  },
  {
    kind: "europa-league", name: "Europa League", type: "continental-cup", format: "group-knockout",
    prizeMoneyWinner: 12_000_000,
    leaguePhaseDays: [33, 54, 75, 103, 117, 159],
    knockoutRounds: [["Quarter-Final", 215], ["Semi-Final", 243], ["Final", 257]],
  },
];

const SQUAD_POSITIONS = ["GK", "GK", "CB", "CB", "CB", "LB", "RB", "CDM", "CM", "CM", "CAM", "LW", "RW", "ST", "ST", "CB", "CM", "GK"] as const;

// Generated European field (elite tier feeds the UCL, mid tier the UEL).
const FOREIGN_CLUBS: { id: string; name: string; short: string; abbr: string; country: string; color: string; strength: number; capacity: number }[] = [
  { id: "eu-real-madrid", name: "Real Madrid", short: "Real Madrid", abbr: "RMA", country: "ESP", color: "#FEBE10", strength: 172, capacity: 81044 },
  { id: "eu-barcelona", name: "Barcelona", short: "Barcelona", abbr: "BAR", country: "ESP", color: "#A50044", strength: 170, capacity: 99354 },
  { id: "eu-bayern", name: "Bayern Munich", short: "Bayern", abbr: "BAY", country: "GER", color: "#DC052D", strength: 169, capacity: 75024 },
  { id: "eu-psg", name: "Paris Saint-Germain", short: "PSG", abbr: "PSG", country: "FRA", color: "#004170", strength: 168, capacity: 47929 },
  { id: "eu-inter", name: "Inter", short: "Inter", abbr: "INT", country: "ITA", color: "#0068A8", strength: 164, capacity: 75923 },
  { id: "eu-atletico", name: "Atlético Madrid", short: "Atlético", abbr: "ATM", country: "ESP", color: "#CB3524", strength: 162, capacity: 70460 },
  { id: "eu-dortmund", name: "Borussia Dortmund", short: "Dortmund", abbr: "BVB", country: "GER", color: "#FDE100", strength: 161, capacity: 81365 },
  { id: "eu-milan", name: "AC Milan", short: "Milan", abbr: "MIL", country: "ITA", color: "#FB090B", strength: 160, capacity: 75817 },
  { id: "eu-juventus", name: "Juventus", short: "Juventus", abbr: "JUV", country: "ITA", color: "#B8B8B8", strength: 159, capacity: 41507 },
  { id: "eu-leverkusen", name: "Bayer Leverkusen", short: "Leverkusen", abbr: "B04", country: "GER", color: "#E32221", strength: 158, capacity: 30210 },
  { id: "eu-benfica", name: "Benfica", short: "Benfica", abbr: "BEN", country: "POR", color: "#E30613", strength: 156, capacity: 64642 },
  { id: "eu-ajax", name: "Ajax", short: "Ajax", abbr: "AJA", country: "NED", color: "#D2122E", strength: 153, capacity: 55600 },
  { id: "eu-roma", name: "Roma", short: "Roma", abbr: "ROM", country: "ITA", color: "#8E1F2F", strength: 152, capacity: 70634 },
  { id: "eu-sevilla", name: "Sevilla", short: "Sevilla", abbr: "SEV", country: "ESP", color: "#F43333", strength: 150, capacity: 43883 },
  { id: "eu-porto", name: "Porto", short: "Porto", abbr: "POR", country: "POR", color: "#00428C", strength: 150, capacity: 50033 },
  { id: "eu-leipzig", name: "RB Leipzig", short: "Leipzig", abbr: "RBL", country: "GER", color: "#DD001F", strength: 149, capacity: 47069 },
  { id: "eu-napoli", name: "Napoli", short: "Napoli", abbr: "NAP", country: "ITA", color: "#12A0D7", strength: 149, capacity: 54726 },
  { id: "eu-sporting", name: "Sporting CP", short: "Sporting", abbr: "SCP", country: "POR", color: "#008057", strength: 148, capacity: 50095 },
  { id: "eu-psv", name: "PSV Eindhoven", short: "PSV", abbr: "PSV", country: "NED", color: "#ED1C24", strength: 147, capacity: 35000 },
  { id: "eu-marseille", name: "Marseille", short: "Marseille", abbr: "OM", country: "FRA", color: "#2FAEE0", strength: 146, capacity: 67394 },
  { id: "eu-frankfurt", name: "Eintracht Frankfurt", short: "Frankfurt", abbr: "SGE", country: "GER", color: "#E1000F", strength: 145, capacity: 51500 },
  { id: "eu-villarreal", name: "Villarreal", short: "Villarreal", abbr: "VIL", country: "ESP", color: "#FFE667", strength: 144, capacity: 23500 },
  { id: "eu-feyenoord", name: "Feyenoord", short: "Feyenoord", abbr: "FEY", country: "NED", color: "#E30613", strength: 143, capacity: 51117 },
  { id: "eu-celtic", name: "Celtic", short: "Celtic", abbr: "CEL", country: "SCO", color: "#018749", strength: 140, capacity: 60411 },
];

function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function hashSeed(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h >>> 0;
}

function seededShuffle<T>(items: T[], seed: string): T[] {
  const arr = [...items];
  let state = hashSeed(seed) || 1;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

export function clubStrength(world: SaveGameWorld, clubId: ID): number {
  const club = world.clubs[clubId];
  if (!club) return 100;
  const squad = club.squadIds.map((id) => world.players[id]).filter((p): p is Player => !!p);
  return topXiAverageAbility(squad);
}

function ensureForeignClubs(world: SaveGameWorld, asOfDate: string): void {
  for (const fc of FOREIGN_CLUBS) {
    if (world.clubs[fc.id]) continue;
    const squad: Player[] = SQUAD_POSITIONS.map((pos, i) => {
      const p = generateProceduralPlayer({
        seed: `${world.seed}::${fc.id}::${i}`,
        nationality: fc.country, minAge: 19, maxAge: 33,
        targetCurrentAbility: fc.strength + (seededShuffle([0], fc.id + i)[0] ?? 0) + ((i * 7) % 13) - 6,
        potentialCeilingBias: 0.25, asOfDate, isYouthProduct: false,
      });
      p.positions = [pos as Player["positions"][number]];
      p.positionFamiliarity = { [pos]: 20 } as Player["positionFamiliarity"];
      p.clubId = fc.id;
      p.contract = {
        playerId: p.id, clubId: fc.id, wageWeekly: wageForAbility(p.currentAbility, 1),
        startDate: asOfDate, expiryDate: addDays(asOfDate, 365 * 3),
      };
      world.players[p.id] = p;
      return p;
    });
    const seed = clubFinanceSeed(squad, fc.capacity, 1, asOfDate);
    const managerId = nanoid(10);
    world.managers[managerId] = {
      id: managerId, firstName: "Head", lastName: "Coach", nationality: fc.country,
      clubId: fc.id, isUserControlled: false, reputation: fc.strength - 20,
      tacticalTendencies: {
        preferredFormation: "4-3-3", mentality: "balanced", pressingIntensity: 55,
        buildUpSpeed: 55, defensiveLine: 55, width: 55, favoursYouth: 40,
        transferAggression: 40, adaptability: 55,
      },
      contract: { wageWeekly: 90000, expiryDate: addDays(asOfDate, 365 * 2) },
      history: [],
    };
    world.clubs[fc.id] = {
      id: fc.id, name: fc.name, shortName: fc.short, abbreviation: fc.abbr,
      countryCode: fc.country, leagueId: "europe-pool", founded: 1900,
      colors: { primary: fc.color, secondary: "#FFFFFF" },
      stadium: { name: `${fc.short} Stadium`, capacity: fc.capacity, avgAttendance: Math.round(fc.capacity * 0.92), pitchQuality: 85, atmosphere: 75 },
      facilities: { trainingFacilities: 15, youthFacilities: 13, medicalFacilities: 14, dataAnalysis: 13, youthRecruitment: 13, stadiumFacilities: 15 },
      finance: {
        balance: seed.balance, transferBudget: seed.transferBudget,
        wageBudgetWeekly: seed.wageBudgetWeekly, wageBudgetUsedWeekly: seed.wageBudgetUsedWeekly,
        sponsorships: seed.sponsorships, broadcastIncomeSeasonal: seed.broadcastIncomeSeasonal,
        matchdayIncomeSeasonal: seed.matchdayIncomeSeasonal,
        debt: 0, ownerInvestmentCap: null, lastTakeoverDate: null,
      },
      squadIds: squad.map((p) => p.id), youthSquadIds: [], staffIds: [],
      managerId, boardConfidence: 65,
      fanSentiment: { overall: 65, boardTrust: 65, ticketDemand: 65, recentTrend: "stable", protestRisk: 5 },
      culture: { playingPhilosophy: "balanced", youthEmphasis: 40, transferPolicy: "sustainable", identityTags: [] },
      reputation: fc.strength, rivalIds: [], trophyCabinet: [],
      isUserControlled: false, captainId: squad[2]?.id ?? null,
    };
  }
}

function makeFixture(
  world: SaveGameWorld, competition: Competition, roundName: string,
  homeClubId: ID, awayClubId: ID, date: string, neutral = false
): Fixture {
  const refereeIds = Object.keys(world.referees);
  const fixture: Fixture = {
    id: nanoid(10), leagueId: null, competitionId: competition.id,
    homeClubId, awayClubId, kickoff: `${date}T19:45:00.000Z`,
    round: `${competition.name} · ${roundName}`,
    venueNeutral: neutral,
    weather: WEATHER_POOL[hashSeed(homeClubId + awayClubId + date) % WEATHER_POOL.length]!,
    refereeId: refereeIds.length ? refereeIds[hashSeed(date + homeClubId) % refereeIds.length]! : "fallback",
    status: "scheduled", result: null,
  };
  world.fixtures[fixture.id] = fixture;
  return fixture;
}

function inbox(world: SaveGameWorld, subject: string, body: string, priority: InboxItem["priority"] = "normal"): void {
  const item: InboxItem = {
    id: nanoid(10), category: "world-news", subject, body,
    date: world.currentDate, read: false, archived: false, priority,
    actions: [{ id: "ack", label: "Acknowledge", kind: "acknowledge" }],
  };
  world.inboxItems[item.id] = item;
}

function drawKnockoutRound(
  world: SaveGameWorld, competition: Competition, config: CompConfig,
  roundIndex: number, entrants: ID[]
): void {
  const [roundName, offset] = config.knockoutRounds[roundIndex]!;
  const date = addDays(competition.seasonStart!, offset);
  const shuffled = seededShuffle(entrants, `${world.seed}::${competition.id}::${roundName}`);
  const fixtureIds: ID[] = [];
  for (let i = 0; i + 1 < shuffled.length; i += 2) {
    const fx = makeFixture(world, competition, roundName, shuffled[i]!, shuffled[i + 1]!, date, roundName === "Final");
    fixtureIds.push(fx.id);
    if (fx.homeClubId === world.userClubId || fx.awayClubId === world.userClubId) {
      const opp = world.clubs[fx.homeClubId === world.userClubId ? fx.awayClubId : fx.homeClubId];
      inbox(world, `${competition.name} draw: ${roundName}`,
        `You've been drawn ${fx.homeClubId === world.userClubId ? "at home to" : "away at"} ${opp?.name ?? "TBC"} in the ${competition.name} ${roundName}, to be played on ${date}.`,
        "high");
    }
  }
  competition.rounds!.push({ name: roundName, date, fixtureIds, drawnAt: world.currentDate });
  competition.currentRound = roundName;
}

function generateLeaguePhase(
  world: SaveGameWorld, competition: Competition, config: CompConfig, entrants: ID[]
): void {
  // Circle-method round robin, first 6 rounds: everyone plays 6 distinct
  // opponents, home/away alternating by round parity.
  const teams = seededShuffle(entrants, `${world.seed}::${competition.id}::league-phase`);
  const n = teams.length;
  let rotation = [...teams];
  config.leaguePhaseDays!.forEach((offset, roundIdx) => {
    const date = addDays(competition.seasonStart!, offset);
    const fixtureIds: ID[] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = rotation[i]!;
      const b = rotation[n - 1 - i]!;
      const [home, away] = roundIdx % 2 === 0 ? [a, b] : [b, a];
      fixtureIds.push(makeFixture(world, competition, `League Phase MD${roundIdx + 1}`, home, away, date).id);
    }
    competition.rounds!.push({ name: `League Phase MD${roundIdx + 1}`, date, fixtureIds, drawnAt: world.currentDate });
    rotation = [rotation[0]!, rotation[n - 1]!, ...rotation.slice(1, n - 1)];
  });
  competition.currentRound = "League Phase";
}

export interface EuropeanQualifiers { championsLeague: ID[]; europaLeague: ID[] }

// Creates all four competitions for a season starting on `seasonStart`
// (the first league Saturday). Replaces any previous season's competitions.
export function generateCompetitions(
  world: SaveGameWorld, seasonStart: string, qualifiers?: EuropeanQualifiers
): void {
  ensureForeignClubs(world, seasonStart);
  const leagueClubs = Object.values(world.leagues).flatMap((l) => l.clubIds);
  const premierLeague = Object.values(world.leagues).find((l) => l.tier === 1);
  const plByStrength = [...(premierLeague?.clubIds ?? [])]
    .sort((a, b) => clubStrength(world, b) - clubStrength(world, a));
  const uclEnglish = qualifiers?.championsLeague?.length ? qualifiers.championsLeague : plByStrength.slice(0, 4);
  const uelEnglish = qualifiers?.europaLeague?.length ? qualifiers.europaLeague : plByStrength.slice(4, 8);
  const foreignElite = FOREIGN_CLUBS.slice(0, 12).map((c) => c.id);
  const foreignMid = FOREIGN_CLUBS.slice(12).map((c) => c.id);

  world.competitions = {};
  for (const config of CONFIGS) {
    const competition: Competition = {
      id: `${config.kind}-${seasonStart.slice(0, 4)}`,
      name: config.name, type: config.type, format: config.format,
      participatingClubIds: [], currentRound: "", kind: config.kind,
      seasonStart, rounds: [], status: "in-progress",
      winnerClubId: null, runnerUpClubId: null, prizeMoneyWinner: config.prizeMoneyWinner,
    };
    world.competitions[competition.id] = competition;

    if (config.kind === "fa-cup" || config.kind === "league-cup") {
      competition.participatingClubIds = [...leagueClubs];
      // Round 1: 12 ties among the 24 weakest entrants; 20 strongest bye.
      const byStrength = [...leagueClubs].sort((a, b) => clubStrength(world, b) - clubStrength(world, a));
      const roundOneEntrants = byStrength.slice(20);
      drawKnockoutRound(world, competition, config, 0, roundOneEntrants);
    } else {
      const entrants = config.kind === "champions-league"
        ? [...uclEnglish, ...foreignElite]
        : [...uelEnglish, ...foreignMid];
      competition.participatingClubIds = entrants;
      generateLeaguePhase(world, competition, config, entrants);
      const userIn = entrants.includes(world.userClubId);
      if (userIn) {
        inbox(world, `${config.name} league phase draw`,
          `You've qualified for the ${config.name}. Six league-phase matches are in the calendar; finish in the top 8 to reach the quarter-finals.`,
          "high");
      }
    }
  }
}

export function competitionWinnerOf(fixture: Fixture): ID | null {
  if (!fixture.result) return null;
  if (fixture.result.winnerClubId) return fixture.result.winnerClubId;
  if (fixture.result.homeGoals > fixture.result.awayGoals) return fixture.homeClubId;
  if (fixture.result.awayGoals > fixture.result.homeGoals) return fixture.awayClubId;
  return null;
}

function resolvePenaltyShootouts(world: SaveGameWorld): void {
  for (const fixture of Object.values(world.fixtures)) {
    if (!fixture.competitionId || fixture.status !== "completed" || !fixture.result) continue;
    if (fixture.round.includes("League Phase")) continue;
    if (fixture.result.homeGoals !== fixture.result.awayGoals || fixture.result.winnerClubId) continue;
    const homeStrength = clubStrength(world, fixture.homeClubId);
    const awayStrength = clubStrength(world, fixture.awayClubId);
    const homeWinProb = 0.5 + (homeStrength - awayStrength) * 0.004;
    const roll = (hashSeed(fixture.id + "pens") % 1000) / 1000;
    const homeWins = roll < homeWinProb;
    const pens = [{ home: 4, away: 2 }, { home: 5, away: 4 }, { home: 3, away: 1 }, { home: 4, away: 3 }][hashSeed(fixture.id) % 4]!;
    fixture.result.winnerClubId = homeWins ? fixture.homeClubId : fixture.awayClubId;
    fixture.result.decidedBy = "penalties";
    fixture.result.penaltyScore = homeWins ? pens : { home: pens.away, away: pens.home };
  }
}

export interface LeaguePhaseRow {
  clubId: ID; played: number; won: number; drawn: number; lost: number;
  goalsFor: number; goalsAgainst: number; goalDifference: number; points: number;
}

export function leaguePhaseTable(world: SaveGameWorld, competition: Competition): LeaguePhaseRow[] {
  const rows = new Map<ID, LeaguePhaseRow>();
  for (const clubId of competition.participatingClubIds) {
    rows.set(clubId, { clubId, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, points: 0 });
  }
  for (const fixture of Object.values(world.fixtures)) {
    if (fixture.competitionId !== competition.id || !fixture.round.includes("League Phase")) continue;
    if (fixture.status !== "completed" || !fixture.result) continue;
    const home = rows.get(fixture.homeClubId); const away = rows.get(fixture.awayClubId);
    if (!home || !away) continue;
    home.played++; away.played++;
    home.goalsFor += fixture.result.homeGoals; home.goalsAgainst += fixture.result.awayGoals;
    away.goalsFor += fixture.result.awayGoals; away.goalsAgainst += fixture.result.homeGoals;
    if (fixture.result.homeGoals > fixture.result.awayGoals) { home.won++; home.points += 3; away.lost++; }
    else if (fixture.result.homeGoals < fixture.result.awayGoals) { away.won++; away.points += 3; home.lost++; }
    else { home.drawn++; away.drawn++; home.points++; away.points++; }
  }
  for (const row of rows.values()) row.goalDifference = row.goalsFor - row.goalsAgainst;
  const anyPlayed = [...rows.values()].some((r) => r.played > 0);
  return [...rows.values()].sort((a, b) =>
    anyPlayed
      ? b.points - a.points || b.goalDifference - a.goalDifference || b.goalsFor - a.goalsFor
      : (world.clubs[a.clubId]?.name ?? "").localeCompare(world.clubs[b.clubId]?.name ?? "")
  );
}

function finishCompetition(world: SaveGameWorld, competition: Competition, finalFixture: Fixture): void {
  const winnerId = competitionWinnerOf(finalFixture);
  if (!winnerId) return;
  const runnerUpId = winnerId === finalFixture.homeClubId ? finalFixture.awayClubId : finalFixture.homeClubId;
  competition.status = "completed";
  competition.winnerClubId = winnerId;
  competition.runnerUpClubId = runnerUpId;
  competition.currentRound = "Completed";
  const season = competition.seasonStart!.slice(0, 4);
  const winner = world.clubs[winnerId];
  const runnerUp = world.clubs[runnerUpId];
  winner?.trophyCabinet.push({ competitionName: competition.name, season, result: "winner" });
  runnerUp?.trophyCabinet.push({ competitionName: competition.name, season, result: "runner-up" });
  if (winner) {
    winner.finance.balance += competition.prizeMoneyWinner ?? 0;
    winner.finance.transferBudget += Math.round((competition.prizeMoneyWinner ?? 0) * 0.5);
  }
  if (runnerUp) runnerUp.finance.balance += Math.round((competition.prizeMoneyWinner ?? 0) / 2);

  const userWon = winnerId === world.userClubId;
  const userRunnerUp = runnerUpId === world.userClubId;
  if (userWon || userRunnerUp) {
    const club = world.clubs[world.userClubId]!;
    club.boardConfidence = Math.min(100, club.boardConfidence + (userWon ? 8 : 4));
    club.fanSentiment.overall = Math.min(100, club.fanSentiment.overall + (userWon ? 10 : 5));
  }
  inbox(world,
    userWon ? `${competition.name} winners!` : `${competition.name} final result`,
    userWon
      ? `You've won the ${competition.name}, beating ${runnerUp?.name} in the final. Prize money of £${(competition.prizeMoneyWinner ?? 0).toLocaleString()} has been banked and the board are delighted.`
      : `${winner?.name} have won the ${competition.name}, beating ${runnerUp?.name} in the final.`,
    userWon ? "urgent" : "normal");
}

// Daily progression: settle shootouts, sim any overdue ties (late draws /
// migrated saves), make the next draw when a round completes, crown winners.
export function progressCompetitions(world: SaveGameWorld): void {
  if (!world.competitions || Object.keys(world.competitions).length === 0) return;

  // Overdue scheduled cup ties (e.g. a draw made after its round date on a
  // migrated save) are simulated so brackets never stall.
  for (const fixture of Object.values(world.fixtures)) {
    if (!fixture.competitionId || fixture.status !== "scheduled") continue;
    if (fixture.kickoff.slice(0, 10) >= world.currentDate) continue;
    const result = simulateFixtureInstantly(world, fixture);
    if (result) { fixture.status = "completed"; fixture.result = result; }
  }
  resolvePenaltyShootouts(world);

  for (const competition of Object.values(world.competitions)) {
    if (competition.status === "completed" || !competition.kind || !competition.rounds) continue;
    const config = CONFIGS.find((c) => c.kind === competition.kind)!;
    const rounds = competition.rounds;
    const lastRound = rounds[rounds.length - 1];
    if (!lastRound) continue;
    const lastFixtures = lastRound.fixtureIds.map((id) => world.fixtures[id]).filter((f): f is Fixture => !!f);
    if (!lastFixtures.every((f) => f.status === "completed")) continue;

    if (lastRound.name === "Final") {
      finishCompetition(world, competition, lastFixtures[0]!);
      continue;
    }

    if (config.leaguePhaseDays && lastRound.name.startsWith("League Phase")) {
      if (rounds.filter((r) => r.name.startsWith("League Phase")).length < config.leaguePhaseDays.length) continue;
      // Seeded quarter-finals: 1v8, 2v7, 3v6, 4v5.
      const table = leaguePhaseTable(world, competition);
      const top8 = table.slice(0, 8).map((r) => r.clubId);
      const [roundName, offset] = config.knockoutRounds[0]!;
      const date = addDays(competition.seasonStart!, offset);
      const fixtureIds: ID[] = [];
      for (let i = 0; i < 4; i++) {
        const fx = makeFixture(world, competition, roundName, top8[i]!, top8[7 - i]!, date);
        fixtureIds.push(fx.id);
        if (fx.homeClubId === world.userClubId || fx.awayClubId === world.userClubId) {
          const opp = world.clubs[fx.homeClubId === world.userClubId ? fx.awayClubId : fx.homeClubId];
          inbox(world, `${competition.name} quarter-final draw`,
            `You finished in the league-phase top 8 and will face ${opp?.name} in the quarter-final on ${date}.`, "high");
        }
      }
      if (competition.participatingClubIds.includes(world.userClubId) && !top8.includes(world.userClubId)) {
        inbox(world, `${competition.name} league phase exit`,
          `Your ${competition.name} run ends in the league phase — the top 8 advance to the quarter-finals.`, "normal");
      }
      rounds.push({ name: roundName, date, fixtureIds, drawnAt: world.currentDate });
      competition.currentRound = roundName;
      continue;
    }

    // Knockout: winners of the last round (+ byes after domestic round 1).
    const winners = lastFixtures.map((f) => competitionWinnerOf(f)).filter((id): id is ID => !!id);
    const knockoutIndex = config.knockoutRounds.findIndex(([name]) => name === lastRound.name);
    let entrants = winners;
    if ((config.kind === "fa-cup" || config.kind === "league-cup") && knockoutIndex === 0) {
      const playedRoundOne = new Set(lastFixtures.flatMap((f) => [f.homeClubId, f.awayClubId]));
      const byes = competition.participatingClubIds.filter((id) => !playedRoundOne.has(id));
      entrants = [...byes, ...winners];
    }
    if (knockoutIndex >= 0 && knockoutIndex + 1 < config.knockoutRounds.length && entrants.length >= 2) {
      drawKnockoutRound(world, competition, config, knockoutIndex + 1, entrants);
    }
  }
  resolvePenaltyShootouts(world);
}
