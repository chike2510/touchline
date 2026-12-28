// ============================================================================
// New-save bootstrap — turns the editable league JSON (src/data/leagues) into
// a fully-populated SaveGameWorld: clubs get full squads (procedurally
// generated unless the JSON specifies real players — see data/README.md),
// a referee pool, a double round-robin fixture list, and an initialised
// calendar starting from the chosen start date.
// ============================================================================
import { nanoid } from "nanoid";
import type {
  Club, Fixture, League, Manager, Player, Referee, SaveGameWorld, WeatherCondition,
} from "@/domain/types";
import { generateProceduralPlayer } from "@/engines/youth/generator";
import { pickAutoLineup, autoAssignSetPieceTakers, buildTacticFromStyle } from "@/engines/tactics/aiTactics";
import premierLeague from "@/data/leagues/premier-league.json";
import { wageForAbility, managerWageForReputation, clubFinanceSeed } from "@/engines/finance/economy";
import { generateCompetitions } from "./competitions";
import eflChampionship from "@/data/leagues/efl-championship.json";
import laLiga from "@/data/leagues/la-liga.json";
import serieA from "@/data/leagues/serie-a.json";
import bundesliga from "@/data/leagues/bundesliga.json";
import ligue1 from "@/data/leagues/ligue-1.json";

// Partial mirrors of the full engine types — every field is optional except
// the handful needed to make a coherent player/manager, since data/README.md
// promises "anything you omit gets a sensible generated default".
interface LeagueJsonPlayer {
  firstName: string; lastName: string; commonName?: string; nationality: string;
  dateOfBirth?: string; height_cm?: number; weight_kg?: number;
  foot?: "left" | "right" | "both";
  positions: Player["positions"];
  currentAbility: number; potentialAbility?: number;
  attributes?: Player["attributes"];
  personality?: Player["personality"];
  traits?: Player["traits"];
}
interface LeagueJsonManager {
  firstName: string; lastName: string; nationality: string;
  reputation?: number;
  tacticalTendencies: {
    preferredFormation: string; mentality: string;
    pressingIntensity?: number; buildUpSpeed?: number; defensiveLine?: number;
    width?: number; favoursYouth?: number; transferAggression?: number; adaptability?: number;
  };
}
interface LeagueJsonClub {
  id: string; name: string; shortName: string; abbreviation: string; founded: number;
  colors: { primary: string; secondary: string };
  stadium: { name: string; capacity: number };
  manager: LeagueJsonManager;
  players?: LeagueJsonPlayer[];
}
interface LeagueJson {
  id: string; name: string; countryCode: string; tier: number; clubs: LeagueJsonClub[];
}

// All editable "real world" leagues that feed a new save — see data/README.md.
// Add more entries here (and drop a matching file in src/data/leagues/) to
// bring in further divisions; every league gets its own round-robin fixture
// list, and the new-game club picker (listStarterClubs) spans all of them.
const LEAGUE_FILES: LeagueJson[] = [
  premierLeague as LeagueJson, laLiga as LeagueJson, serieA as LeagueJson,
  bundesliga as LeagueJson, ligue1 as LeagueJson, eflChampionship as LeagueJson,
];
const LEAGUE_REPUTATION: Record<string, number> = {
  "premier-league": 95, "la-liga": 92, "serie-a": 90, bundesliga: 90, "ligue-1": 86, "efl-championship": 62,
};

export const WEATHER_POOL: WeatherCondition[] = ["clear", "overcast", "rain", "windy", "cold"];
// 25-man first-team template (22 used for tier-2): 3 GK, 9 DEF, 7 MID, 6 FWD.
const SQUAD_POSITIONS = [
  "GK", "LB", "RB", "CB", "CB", "CDM", "CM", "CAM", "LW", "RW", "ST",
  "GK", "LB", "RB", "CB", "CDM", "CM", "CAM", "LW", "RW", "ST",
  "GK", "CB", "CM", "ST",
] as const;
const FILLER_NATIONS = ["BRA", "FRA", "ESP", "POR", "NED", "NGA", "GER", "ITA"];

// Fills every engine-managed field a JSON seed player doesn't (and can't)
// specify — form/morale/fatigue/contract/etc. start at neutral career-start
// values, same as a freshly generated regen. Attributes/personality/traits
// are only defaulted (borrowing the procedural generator's tables) when the
// JSON omits them, per data/README.md's "sensible generated default" promise.
function playerFromJson(json: LeagueJsonPlayer, seed: string, asOfDate: string): Player {
  const fallback = generateProceduralPlayer({
    seed, nationality: json.nationality, minAge: 18, maxAge: 33,
    targetCurrentAbility: json.currentAbility, potentialCeilingBias: 0.3,
    asOfDate, isYouthProduct: false,
  });
  const dob = json.dateOfBirth ?? fallback.dateOfBirth;
  const positionFamiliarity: Player["positionFamiliarity"] = {};
  json.positions.forEach((p, i) => { positionFamiliarity[p] = i === 0 ? 20 : 14; });

  return {
    ...fallback,
    firstName: json.firstName, lastName: json.lastName, commonName: json.commonName,
    nationality: json.nationality, dateOfBirth: dob,
    height_cm: json.height_cm ?? fallback.height_cm, weight_kg: json.weight_kg ?? fallback.weight_kg,
    foot: json.foot ?? fallback.foot,
    positions: json.positions, positionFamiliarity,
    attributes: json.attributes ?? fallback.attributes,
    personality: json.personality ?? fallback.personality,
    traits: json.traits ?? fallback.traits,
    currentAbility: json.currentAbility,
    potentialAbility: json.potentialAbility ?? Math.max(json.currentAbility, fallback.potentialAbility),
    isRegen: false,
    faceSeed: seed,
  };
}

function buildSquad(seedPrefix: string, nationality: string, asOfDate: string, clubStrength: number, tier: number, jsonPlayers?: LeagueJsonPlayer[]): Player[] {
  const real = (jsonPlayers ?? []).map((p, i) => playerFromJson(p, `${seedPrefix}::real::${i}`, asOfDate));
  // Fill to a full squad (25 top-flight / 22 tier-2) around the named real
  // players, topping up whichever template positions are still short so
  // every club has cover in goal, defence, midfield and attack.
  const target = tier === 1 ? 25 : 22;
  const have: Record<string, number> = {};
  for (const p of real) have[p.positions[0]!] = (have[p.positions[0]!] ?? 0) + 1;
  const want: Record<string, number> = {};
  for (const pos of SQUAD_POSITIONS.slice(0, target)) want[pos] = (want[pos] ?? 0) + 1;
  const missing: string[] = [];
  for (const [pos, n] of Object.entries(want)) {
    for (let i = have[pos] ?? 0; i < n; i++) missing.push(pos);
  }
  // If named players already cover the template but the squad is still
  // short (e.g. 23 real players), pad with versatile midfielders.
  while (real.length + missing.length < target) missing.push("CM");

  // Never exceed the target squad size (a club with 23 named players
  // only needs its two most important gaps filled, not seven).
  const priority = ["GK", "CB", "LB", "RB", "CDM", "ST", "CM", "LW", "RW", "CAM"];
  missing.sort((a, b) => priority.indexOf(a) - priority.indexOf(b));
  const toFill = missing.slice(0, Math.max(0, target - real.length));
  // Anchor filler quality on the named players when we have enough of
  // them — manager reputation doesn't track squad strength (Bournemouth
  // 160 vs Liverpool 137 in the seed data).
  const realTopXi = [...real].sort((a, b) => b.currentAbility - a.currentAbility).slice(0, 11);
  const anchor = real.length >= 8
    ? realTopXi.reduce((sum, p) => sum + p.currentAbility, 0) / realTopXi.length
    : clubStrength;
  const generated = toFill.map((pos, i) => {
    // Depth players taper below the club's strength anchor so the bench
    // isn't as good (or as expensive) as the starting XI.
    const taper = Math.min(28, i * 2.5);
    const nation = i % 3 === 2 ? FILLER_NATIONS[(i + clubStrength) % FILLER_NATIONS.length]! : nationality;
    const player = generateProceduralPlayer({
      seed: `${seedPrefix}::fill::${i}::${pos}`,
      nationality: nation,
      minAge: 18, maxAge: 33,
      targetCurrentAbility: Math.max(55, anchor - 6 - taper + (Math.random() * 12 - 6)),
      potentialCeilingBias: 0.3,
      asOfDate,
      isYouthProduct: false,
    });
    player.positions = [pos as Player["positions"][number]];
    player.positionFamiliarity = { [pos]: 20 } as Player["positionFamiliarity"];
    return player;
  });

  return [...real, ...generated];
}

export function generateRoundRobinFixtures(clubIds: string[], startDate: string): { homeClubId: string; awayClubId: string; kickoff: string; round: string }[] {
  const ids = [...clubIds];
  if (ids.length % 2 !== 0) ids.push("BYE");
  const rounds = ids.length - 1;
  const half = ids.length / 2;
  const fixtures: { homeClubId: string; awayClubId: string; kickoff: string; round: string }[] = [];
  // Space rounds fractionally so every league's season spans exactly the
  // same Aug-May window and all leagues finish on the same day (24-team
  // Championship rounds every ~5.8 days, 18-team Bundesliga/Ligue 1 every
  // ~7.8) — season rollover, promotion/relegation and European
  // qualification all key off that shared finish.
  const totalRounds = rounds * 2;
  const roundOffset = (roundIndex: number) =>
    Math.round((roundIndex * 259) / Math.max(1, totalRounds - 1));
  let current = [...ids];
  const start = new Date(startDate + "T15:00:00Z");

  for (let leg = 0; leg < 2; leg++) {
    let roundStart = new Date(start);
    let working = [...ids];
    for (let r = 0; r < rounds; r++) {
      const kickoff = new Date(roundStart);
      kickoff.setUTCDate(kickoff.getUTCDate() + roundOffset(leg * rounds + r));
      for (let i = 0; i < half; i++) {
        const a = working[i]!;
        const b = working[working.length - 1 - i]!;
        if (a === "BYE" || b === "BYE") continue;
        const [home, away] = leg === 0 ? [a, b] : [b, a];
        fixtures.push({ homeClubId: home, awayClubId: away, kickoff: kickoff.toISOString(), round: `Round ${leg * rounds + r + 1}` });
      }
      // rotate all but the first element
      working = [working[0]!, working[working.length - 1]!, ...working.slice(1, working.length - 1)];
    }
  }
  void current;
  return fixtures;
}

export interface NewSaveParams {
  managerFirstName: string;
  managerLastName: string;
  managerNationality: string;
  userClubId: string; // must match a club id in the league JSON
  startDate: string; // ISO date, e.g. "2026-08-08"
}

export function createStarterWorld(params: NewSaveParams): SaveGameWorld {
  const seed = nanoid(16);

  const clubs: Record<string, Club> = {};
  const players: Record<string, Player> = {};
  const managers: Record<string, Manager> = {};
  const referees: Record<string, Referee> = {};
  const leagues: Record<string, League> = {};
  const fixtures: Record<string, Fixture> = {};

  const refNations = ["ENG", "ESP", "ITA", "FRA"];
  for (let i = 0; i < 4; i++) {
    const id = nanoid(8);
    referees[id] = {
      id, firstName: `Referee`, lastName: `${i + 1}`, nationality: refNations[i % refNations.length]!,
      strictness: 40 + Math.random() * 40, advantagePlay: 40 + Math.random() * 40,
      homeBias: Math.random() * 6 - 3, consistency: 50 + Math.random() * 40,
    };
  }
  const refereeIds = Object.keys(referees);

  for (const leagueData of LEAGUE_FILES) {
    for (const clubJson of leagueData.clubs) {
      const clubStrength = clubJson.manager.reputation ?? 70 + Math.random() * 60; // club-quality anchor
      const squad = buildSquad(`${seed}::${clubJson.id}`, leagueData.countryCode, params.startDate, clubStrength, leagueData.tier, clubJson.players);
      const defaultCaptainId = squad.length > 0
        ? [...squad].sort((a, b) => b.attributes.mental.leadership - a.attributes.mental.leadership)[0]!.id
        : null;
      for (const p of squad) {
        p.clubId = clubJson.id;
        p.contract = {
          playerId: p.id, clubId: clubJson.id, wageWeekly: wageForAbility(p.currentAbility, leagueData.tier),
          startDate: params.startDate, expiryDate: addYears(params.startDate, 2 + Math.floor(Math.random() * 3)),
        };
        players[p.id] = p;
      }

      const managerId = nanoid(10);
      managers[managerId] = {
        id: managerId,
        firstName: clubJson.manager.firstName, lastName: clubJson.manager.lastName,
        nationality: clubJson.manager.nationality,
        clubId: clubJson.id === params.userClubId ? null : clubJson.id,
        isUserControlled: false,
        reputation: clubJson.manager.reputation ?? 60 + Math.random() * 40,
        tacticalTendencies: {
          preferredFormation: clubJson.manager.tacticalTendencies.preferredFormation,
          mentality: (clubJson.manager.tacticalTendencies.mentality as Manager["tacticalTendencies"]["mentality"]) ?? "balanced",
          pressingIntensity: clubJson.manager.tacticalTendencies.pressingIntensity ?? 40 + Math.random() * 40,
          buildUpSpeed: clubJson.manager.tacticalTendencies.buildUpSpeed ?? 40 + Math.random() * 40,
          defensiveLine: clubJson.manager.tacticalTendencies.defensiveLine ?? 40 + Math.random() * 40,
          width: clubJson.manager.tacticalTendencies.width ?? 40 + Math.random() * 40,
          favoursYouth: clubJson.manager.tacticalTendencies.favoursYouth ?? Math.random() * 60,
          transferAggression: clubJson.manager.tacticalTendencies.transferAggression ?? Math.random() * 60,
          adaptability: clubJson.manager.tacticalTendencies.adaptability ?? 30 + Math.random() * 50,
        },
        contract: { wageWeekly: managerWageForReputation(clubJson.manager.reputation ?? 100, leagueData.tier), expiryDate: addYears(params.startDate, 3) },
        history: [],
      };

      clubs[clubJson.id] = {
        id: clubJson.id, name: clubJson.name, shortName: clubJson.shortName, abbreviation: clubJson.abbreviation,
        countryCode: leagueData.countryCode, leagueId: leagueData.id, founded: clubJson.founded,
        colors: clubJson.colors,
        stadium: { name: clubJson.stadium.name, capacity: clubJson.stadium.capacity, avgAttendance: Math.round(clubJson.stadium.capacity * 0.92), pitchQuality: 70, atmosphere: 60 },
        facilities: { trainingFacilities: 10, youthFacilities: 8, medicalFacilities: 9, dataAnalysis: 7, youthRecruitment: 8, stadiumFacilities: 10 },
        finance: (() => {
          const seed = clubFinanceSeed(squad, clubJson.stadium.capacity, leagueData.tier, params.startDate);
          return {
            balance: seed.balance, transferBudget: seed.transferBudget,
            wageBudgetWeekly: seed.wageBudgetWeekly, wageBudgetUsedWeekly: seed.wageBudgetUsedWeekly,
            sponsorships: seed.sponsorships,
            broadcastIncomeSeasonal: seed.broadcastIncomeSeasonal,
            matchdayIncomeSeasonal: seed.matchdayIncomeSeasonal,
            debt: 0, ownerInvestmentCap: null, lastTakeoverDate: null,
          };
        })(),
        squadIds: squad.map((p) => p.id),
        youthSquadIds: [],
        staffIds: [],
        managerId: clubJson.id === params.userClubId ? null : managerId,
        boardConfidence: 65,
        fanSentiment: { overall: 60, boardTrust: 60, ticketDemand: 60, recentTrend: "stable", protestRisk: 10 },
        culture: { playingPhilosophy: "balanced", youthEmphasis: 40, transferPolicy: "sustainable", identityTags: [] },
        reputation: Math.round(clubStrength),
        rivalIds: [],
        trophyCabinet: [],
        isUserControlled: clubJson.id === params.userClubId,
        captainId: defaultCaptainId,
      };
    }

    const clubIds = leagueData.clubs.map((c) => c.id);
    const rawFixtures = generateRoundRobinFixtures(clubIds, nextSaturday(params.startDate));
    rawFixtures.forEach((f, i) => {
      const id = nanoid(10);
      fixtures[id] = {
        id, leagueId: leagueData.id, competitionId: null,
        homeClubId: f.homeClubId, awayClubId: f.awayClubId, kickoff: f.kickoff, round: f.round,
        venueNeutral: false, weather: WEATHER_POOL[i % WEATHER_POOL.length]!,
        refereeId: refereeIds[i % refereeIds.length]!, status: "scheduled", result: null,
      };
    });

    leagues[leagueData.id] = {
      id: leagueData.id, name: leagueData.name, countryCode: leagueData.countryCode, tier: leagueData.tier,
      clubIds, format: { type: "round-robin-double", matchdaysTotal: (clubIds.length - 1) * 2 },
      reputation: LEAGUE_REPUTATION[leagueData.id] ?? (leagueData.tier === 1 ? 85 : 60),
      promotionSlots: leagueData.tier > 1 ? 3 : 0,
      // Only England has a second division in the database, so only
      // English clubs actually go up/down; other top flights reset.
      relegationSlots: leagueData.countryCode === "ENG" && leagueData.tier === 1 ? 3 : 0,
      seasonStart: nextSaturday(params.startDate),
      continentalQualification: [],
    };
  }

  const userManagerId = nanoid(10);
  managers[userManagerId] = {
    id: userManagerId, firstName: params.managerFirstName, lastName: params.managerLastName,
    nationality: params.managerNationality, clubId: params.userClubId, isUserControlled: true,
    reputation: 40,
    tacticalTendencies: {
      preferredFormation: "4-3-3", mentality: "balanced", pressingIntensity: 50, buildUpSpeed: 50,
      defensiveLine: 50, width: 50, favoursYouth: 50, transferAggression: 50, adaptability: 50,
    },
    contract: { wageWeekly: 50000, expiryDate: addYears(params.startDate, 2) },
    history: [],
  };
  clubs[params.userClubId]!.managerId = userManagerId;

  const userSquad = clubs[params.userClubId]!.squadIds;
  // A naive "first 11 in squad order" slice put both goalkeepers in the
  // starting XI whenever a club's JSON lists two keepers back to back
  // (every club here does, for depth) — pickAutoLineup builds a real
  // balanced XI (1 GK, correct outfield shape) the same way AI clubs get
  // their lineup, so the user's own default tactic doesn't start broken.
  const { startingXI } = pickAutoLineup(userSquad, players, "4-3-3");
  const defaultUserTactic = autoAssignSetPieceTakers(
    buildTacticFromStyle("control-possession", "4-3-3", startingXI, "Starting XI"),
    startingXI, players
  );

  const world: SaveGameWorld = {
    saveId: "", // filled in by saveManager.createNewSave
    currentDate: params.startDate,
    seed,
    managers, clubs, players, staff: {},
    leagues,
    competitions: {},
    referees, fixtures,
    rivalries: {}, achievements: {}, transferListings: {}, transferOffers: {}, scoutingReports: {},
    inboxItems: {}, mediaStories: {},
    userClubId: params.userClubId, userManagerId,
    calendar: {},
    activeTactic: defaultUserTactic,
    savedTactics: [defaultUserTactic],
  };
  generateCompetitions(world, nextSaturday(params.startDate));
  return world;
}

function addYears(iso: string, years: number): string {
  const d = new Date(iso);
  d.setFullYear(d.getFullYear() + years);
  return d.toISOString().slice(0, 10);
}

export function nextSaturday(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  const day = d.getUTCDay();
  const delta = (6 - day + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export interface StarterClub {
  id: string; name: string; leagueId: string; leagueName: string;
  countryCode: string; tier: number; abbreviation: string; color: string; strength: number;
}
export function listStarterClubs(): StarterClub[] {
  return LEAGUE_FILES.flatMap((leagueData) =>
    leagueData.clubs.map((c) => ({
      id: c.id, name: c.name, leagueId: leagueData.id, leagueName: leagueData.name,
      countryCode: leagueData.countryCode, tier: leagueData.tier,
      abbreviation: c.abbreviation, color: c.colors.primary,
      strength: c.manager.reputation ?? 100,
    })),
  );
}
