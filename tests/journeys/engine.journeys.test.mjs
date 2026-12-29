// Critical-journey tests (engine/store level) — outside-in journeys a
// manager actually takes, asserted on user-visible outcomes, run with
// Node's built-in test runner. No new dependencies: the TS engines are
// imported directly via --experimental-strip-types + scripts/alias-loader.mjs
// (same harness scripts/sim-styles.mjs already used).
//
// Run: npm run test:journeys:engine   (see docs/CRITICAL_JOURNEYS.md)
//
// Determinism: world creation uses Math.random/nanoid for filler players,
// so assertions are structural (counts, ordering, invariants), never exact
// generated values. Match sims use the engine's seeded RNG (mulberry32 via
// initMatchState's seed), so a given seed + teams reproduces exactly.
import { test, before } from "node:test";
import assert from "node:assert/strict";

import { listStarterClubs, createStarterWorld } from "../../src/engines/world/newSave.ts";
import { computeStandings, clubSortName } from "../../src/engines/world/standings.ts";
import { buildTacticFromStyle, FORMATION_SLOTS } from "../../src/engines/tactics/aiTactics.ts";
import { TACTICAL_STYLES, STYLE_ORDER } from "../../src/engines/tactics/styles.ts";
import {
  resolveShapeCoords, hasCustomPositions, customPositionCount,
  orderAssignments, coordsForFormation,
} from "../../src/engines/tactics/positionCoords.ts";
import { shapeSuitability, styleCoherence, displacementFactor } from "../../src/engines/tactics/effectiveness.ts";
import { initMatchState, simulateToMinute } from "../../src/engines/match/matchEngine.ts";
import { buildMatchResultFromState } from "../../src/engines/match/matchResult.ts";
import { simulateFixtureInstantly } from "../../src/engines/world/simulateFixture.ts";
import { migrateSaveWorld } from "../../src/engines/persistence/migrateSaveWorld.ts";

const USER_CLUB_ID = "club-arsenal";
let world;

before(() => {
  world = createStarterWorld({
    managerFirstName: "Journey",
    managerLastName: "Tester",
    managerNationality: "ENG",
    userClubId: USER_CLUB_ID,
    startDate: "2026-08-08",
  });
});

// ---------------------------------------------------------------------------
// Journey 1: new career creation — club select -> world generated
// ---------------------------------------------------------------------------
test("new career: club picker spans 120 clubs across six divisions", () => {
  const clubs = listStarterClubs();
  assert.equal(clubs.length, 120, "starter club list should offer 120 clubs");
  const byLeague = {};
  for (const c of clubs) byLeague[c.leagueId] = (byLeague[c.leagueId] ?? 0) + 1;
  assert.deepEqual(byLeague, {
    "premier-league": 20,
    "la-liga": 20,
    "serie-a": 20,
    bundesliga: 18,
    "ligue-1": 18,
    "efl-championship": 24,
  });
  assert.ok(clubs.some((c) => c.id === USER_CLUB_ID), "chosen club is selectable");
});

test("new career: world generates 120 clubs with squads, fixtures and a valid XI", () => {
  assert.equal(Object.keys(world.clubs).length, 120);
  assert.equal(Object.keys(world.leagues).length, 6);
  assert.ok(Object.keys(world.fixtures).length > 2000, "full fixture lists generated");
  assert.ok(Object.keys(world.competitions).length > 0, "cups/Europe generated");

  const club = world.clubs[USER_CLUB_ID];
  assert.equal(world.userClubId, USER_CLUB_ID);
  assert.equal(club.isUserControlled, true);
  assert.equal(world.managers[world.userManagerId].isUserControlled, true);
  assert.equal(world.managers[world.userManagerId].clubId, USER_CLUB_ID);

  // Every club can field a team; the user's squad is a full 25.
  for (const c of Object.values(world.clubs)) {
    assert.ok(c.squadIds.length >= 18, `${c.name} squad too small: ${c.squadIds.length}`);
    for (const id of c.squadIds) assert.ok(world.players[id], `${c.name} squad id resolves`);
  }
  assert.equal(club.squadIds.length, 25);

  // Default tactic: a real balanced XI — 11 unique players, exactly one GK.
  const xi = Object.keys(world.activeTactic.playerRoles);
  assert.equal(xi.length, 11);
  assert.equal(new Set(xi).size, 11);
  const slots = Object.values(world.activeTactic.inPossession.slotAssignments);
  assert.equal(slots.filter((s) => s === "GK").length, 1, "exactly one goalkeeper in the XI");
  for (const id of xi) assert.ok(club.squadIds.includes(id), "XI drawn from the user's squad");
});

test("new career: pre-season league table is alphabetical with real positions", () => {
  for (const leagueId of ["premier-league", "la-liga", "efl-championship"]) {
    const table = computeStandings(world, leagueId);
    assert.equal(table.length, world.leagues[leagueId].clubIds.length);
    assert.ok(table.every((r) => r.played === 0 && r.points === 0), "no games played yet");
    const names = table.map((r) => clubSortName(world.clubs[r.clubId].name));
    const sorted = [...names].sort((a, b) => a.localeCompare(b));
    assert.deepEqual(names, sorted, `${leagueId} table reads A-Z before kickoff`);
  }
  // FM convention: "AFC Bournemouth" sorts under B, not A.
  const plNames = computeStandings(world, "premier-league").map((r) => world.clubs[r.clubId].name);
  assert.ok(
    plNames.indexOf("AFC Bournemouth") > plNames.indexOf("Aston Villa"),
    "AFC Bournemouth sits under B in the pre-season table",
  );
  assert.equal(plNames[0], "Arsenal", "user's club is 1st alphabetically, not pinned there");
});

// ---------------------------------------------------------------------------
// Journey 2: tactics — drag a player to a custom position, shape persists,
// engine suitability reacts
// ---------------------------------------------------------------------------
test("tactics: dragged custom position persists per phase and moves suitability", () => {
  const tactic = structuredClone(world.activeTactic);
  const slots = FORMATION_SLOTS[tactic.inPossession.formation];
  const assignments = orderAssignments(slots, tactic.inPossession.slotAssignments);
  const stIndex = slots.indexOf("ST");
  const stId = assignments[stIndex];
  const st = world.players[stId];
  const role = tactic.playerRoles[stId]?.roleCode;
  const baseline = shapeSuitability(st, tactic.inPossession, role);
  const stDefault = coordsForFormation(tactic.inPossession.formation)[stIndex];

  // Small sensible tweak (drop a few yards deeper): marginal gain.
  tactic.inPossession.customPositions = {
    [stIndex]: { x: stDefault.x + 4, y: stDefault.y - 6 },
  };
  assert.equal(hasCustomPositions(tactic.inPossession), true);
  assert.equal(customPositionCount(tactic.inPossession), 1);
  assert.deepEqual(resolveShapeCoords(tactic.inPossession)[stIndex], {
    x: stDefault.x + 4, y: stDefault.y - 6,
  });
  const tweaked = shapeSuitability(st, tactic.inPossession, role);
  assert.ok(tweaked > baseline, `small tweak should help suitability (${baseline} -> ${tweaked})`);

  // Dragging the striker into his own box: suitability drops hard.
  tactic.inPossession.customPositions = { [stIndex]: { x: 50, y: 8 } };
  const stretched = shapeSuitability(st, tactic.inPossession, role);
  assert.ok(stretched < baseline * 0.85, `wild drag should hurt (${baseline} -> ${stretched})`);
  assert.ok(displacementFactor(stDefault, { x: 50, y: 8 }) < 0.85);

  // Phases are independent: an out-of-possession custom spot does not leak
  // into the in-possession shape.
  tactic.inPossession.customPositions = { [stIndex]: { x: stDefault.x + 4, y: stDefault.y - 6 } };
  tactic.outOfPossession.customPositions = { 1: { x: 20, y: 30 } };
  assert.equal(customPositionCount(tactic.inPossession), 1);
  assert.equal(customPositionCount(tactic.outOfPossession), 1);
  assert.deepEqual(resolveShapeCoords(tactic.outOfPossession)[1], { x: 20, y: 30 });

  // The custom shape survives the save round-trip (JSON: numeric slot keys
  // become strings — resolveShapeCoords must still find them).
  const reloaded = JSON.parse(JSON.stringify(tactic));
  assert.equal(hasCustomPositions(reloaded.inPossession), true);
  assert.deepEqual(resolveShapeCoords(reloaded.inPossession)[stIndex], {
    x: stDefault.x + 4, y: stDefault.y - 6,
  });
});

// ---------------------------------------------------------------------------
// Journey 3: play style apply — instructions rewired coherently, and the
// style actually changes how a match plays (possession differentiation)
// ---------------------------------------------------------------------------
test("play style: every style rewires mentality + all instruction bundles", () => {
  assert.equal(STYLE_ORDER.length, 11, "11 team play styles on offer");
  const xi = Object.keys(world.activeTactic.playerRoles);
  for (const styleId of STYLE_ORDER) {
    const tactic = buildTacticFromStyle(styleId, "4-3-3", xi);
    const d = TACTICAL_STYLES[styleId].defaults;
    assert.equal(tactic.tacticalStyleId, styleId);
    assert.equal(tactic.mentality, d.mentality, `${styleId} mentality`);
    assert.deepEqual(tactic.inPossession.instructions, d.inPossession, `${styleId} in-possession`);
    assert.deepEqual(tactic.outOfPossession.instructions, d.outOfPossession, `${styleId} out-of-possession`);
    assert.deepEqual(tactic.attack, d.attack, `${styleId} attack`);
    assert.deepEqual(tactic.transition, d.transition, `${styleId} transition`);
    assert.equal(styleCoherence(tactic), 1, `${styleId} starts at full identity coherence`);
  }
  // Spot-check the identity the manager sees: Gegenpress is not Clean Slate.
  const press = buildTacticFromStyle("gegenpress", "4-3-3", xi);
  assert.equal(press.outOfPossession.instructions.closingDown, "all-over");
  assert.equal(press.outOfPossession.instructions.defensiveLine, "high");
  const bus = buildTacticFromStyle("park-the-bus", "4-3-3", xi);
  assert.equal(bus.outOfPossession.instructions.closingDown, "sit-back");
  assert.equal(bus.mentality, "very-defensive");
});

// Equal-teams fixture builder adapted from scripts/sim-styles.mjs: identical
// players both sides, neutral venue, home/away swapped — any gap is style.
const SIM_SLOTS = ["GK", "LB", "CB", "CB", "RB", "CM", "CDM", "CM", "LW", "ST", "RW"];
function makeSimPlayer(id, clubId, position) {
  const group = (keys, v) => Object.fromEntries(keys.map((k) => [k, v]));
  return {
    id, firstName: "Sim", lastName: id, nationality: "ENG", dateOfBirth: "2000-01-01",
    height_cm: 182, weight_kg: 78, foot: "right",
    positions: [position], positionFamiliarity: { [position]: 20 },
    attributes: {
      technical: group(["passing", "dribbling", "firstTouch", "finishing", "crossing", "heading", "marking", "tackling", "longShots", "freeKicks", "penalties", "setPieceDelivery"], 13),
      mental: group(["vision", "composure", "decisions", "anticipation", "positioning", "concentration", "workRate", "teamwork", "leadership", "aggression", "bravery", "determination"], 13),
      physical: { ...group(["pace", "acceleration", "stamina", "strength", "agility", "balance", "jumping", "naturalFitness"], 13), injuryProneness: 8 },
      goalkeeping: group(["handling", "reflexes", "shotStopping", "aerialCommand", "distribution", "oneOnOnes", "sweeping"], position === "GK" ? 14 : 5),
    },
    personality: { traits: ["team-player"], professionalism: 13, ambition: 13, loyalty: 13, pressureResistance: 13, sociability: 13, controversyTendency: 5 },
    traits: [], currentAbility: 130, potentialAbility: 140, form: 0, morale: 70,
    fatigue: 0, sharpness: 90, injuryStatus: null, suspension: null,
    clubId, nationalTeamId: null, contract: null, careerHistory: [],
    seasonStats: { appearances: 0, starts: 0, goals: 0, assists: 0, minutesPlayed: 0, yellowCards: 0, redCards: 0, averageRating: 0, cleanSheets: 0, motmAwards: 0, shots: 0, shotsOnTarget: 0 },
    isYouthProduct: false, isRegen: true, faceSeed: id,
  };
}
function makeSimTeam(clubId, styleId) {
  const xi = SIM_SLOTS.map((_, i) => `${clubId}-p${i}`);
  const players = {};
  SIM_SLOTS.forEach((pos, i) => { players[xi[i]] = makeSimPlayer(xi[i], clubId, pos); });
  const tactic = buildTacticFromStyle(styleId, "4-3-3", xi);
  tactic.familiarity = 70;
  return { setup: { clubId, tactic, startingXI: xi, bench: [], substitutesUsed: 0, maxSubstitutions: 5 }, players };
}
const SIM_REFEREE = {
  id: "ref", firstName: "Sim", lastName: "Ref", nationality: "ENG",
  strictness: 50, advantagePlay: 50, homeBias: 0, consistency: 70,
};
function simEqualTeams(styleA, styleB, matches) {
  let possA = 0, passesA = 0, passesB = 0;
  for (let i = 0; i < matches; i++) {
    const aHome = i % 2 === 0;
    const teamA = makeSimTeam("clubA", styleA);
    const teamB = makeSimTeam("clubB", styleB);
    const players = { ...teamA.players, ...teamB.players };
    const state = initMatchState(
      aHome ? teamA.setup : teamB.setup,
      aHome ? teamB.setup : teamA.setup,
      { fixtureId: `journey-${i}`, weather: "clear", referee: SIM_REFEREE, isNeutralVenue: true, homeAdvantageStrength: 0 },
      12345 + i * 977,
      players,
    );
    simulateToMinute(state, 90, players, { clubA: 65, clubB: 65 }, { clubA: 70, clubB: 70 });
    assert.equal(state.status, "finished");
    const ticks = state.possessionHomeTicks + state.possessionAwayTicks;
    possA += ((aHome ? state.possessionHomeTicks : state.possessionAwayTicks) / ticks) * 100;
    passesA += aHome ? state.passesHome : state.passesAway;
    passesB += aHome ? state.passesAway : state.passesHome;
  }
  return { possA: possA / matches, passesA: passesA / matches, passesB: passesB / matches };
}

test("play style: Control Possession dominates the ball vs Direct Counter (seeded)", () => {
  const { possA, passesA, passesB } = simEqualTeams("control-possession", "direct-counter-attack", 8);
  // Reference run (scripts/sim-styles.mjs, 20 matches): ~65% vs ~35%,
  // ~559 vs ~251 passes. Assert the identity gap, not exact numbers, so
  // small engine tuning does not flake the journey.
  assert.ok(possA > 57, `control side should own possession, got ${possA.toFixed(1)}%`);
  assert.ok(passesA > passesB * 1.5, `control side should pass far more (${passesA.toFixed(0)} vs ${passesB.toFixed(0)})`);
});

test("play style: identical styles stay near 50/50 (no phantom edge)", () => {
  const { possA } = simEqualTeams("clean-slate", "clean-slate", 6);
  assert.ok(possA > 42 && possA < 58, `mirror match should be even, got ${possA.toFixed(1)}%`);
});

// ---------------------------------------------------------------------------
// Journey 4: match sim completes — result, team stats, player ratings
// ---------------------------------------------------------------------------
test("match sim: a fixture completes with result, stats and a ratings table", () => {
  const fixture = Object.values(world.fixtures)
    .filter((f) => f.leagueId === "premier-league")
    .sort((a, b) => (a.kickoff < b.kickoff ? -1 : 1))[0];
  const result = simulateFixtureInstantly(world, fixture);
  assert.ok(result, "fixture simulated");

  // Result is coherent: scorers account for the goals, xG/possession sane.
  assert.ok(Number.isInteger(result.homeGoals) && result.homeGoals >= 0);
  assert.ok(Number.isInteger(result.awayGoals) && result.awayGoals >= 0);
  assert.equal(result.scorers.filter((s) => s.clubId === fixture.homeClubId).length, result.homeGoals);
  assert.equal(result.scorers.filter((s) => s.clubId === fixture.awayClubId).length, result.awayGoals);
  assert.ok(result.possessionHome >= 5 && result.possessionHome <= 95);
  assert.ok(result.homeXg >= 0 && result.awayXg >= 0);
  assert.ok(result.attendance > 0);

  // Team stats generated for both sides (the post-match panel's data).
  const s = result.stats;
  for (const key of ["shotsHome", "shotsAway", "passesHome", "passesAway", "cornersHome", "tacklesHome", "savesHome"]) {
    assert.ok(Number.isFinite(s[key]) && s[key] >= 0, `stat ${key} present`);
  }
  assert.ok(s.passesHome + s.passesAway > 300, "both teams actually passed the ball");
  assert.ok(s.shotsOnTargetHome <= s.shotsHome && s.shotsOnTargetAway <= s.shotsAway);

  // Ratings table data: every starter rated, MOTM is the top rating.
  const ratings = Object.entries(result.playerRatings);
  assert.ok(ratings.length >= 22, `22 starters rated, got ${ratings.length}`);
  for (const [, rating] of ratings) assert.ok(rating >= 3 && rating <= 10, `rating in range: ${rating}`);
  assert.ok(result.motmPlayerId, "man of the match chosen");
  const topRating = Math.max(...ratings.map(([, r]) => r));
  assert.equal(result.playerRatings[result.motmPlayerId], topRating, "MOTM holds the top rating");
  const sortedDesc = [...ratings].sort((a, b) => b[1] - a[1]);
  assert.equal(sortedDesc[0][0], result.motmPlayerId, "ratings sort puts MOTM first");
});

test("match sim: seeded engine reproduces the same match exactly", () => {
  const run = () => {
    const home = makeSimTeam("clubA", "gegenpress");
    const away = makeSimTeam("clubB", "park-the-bus");
    const players = { ...home.players, ...away.players };
    const state = initMatchState(home.setup, away.setup, {
      fixtureId: "seeded", weather: "rain", referee: SIM_REFEREE,
      isNeutralVenue: false, homeAdvantageStrength: 0.6,
    }, 424242, players);
    simulateToMinute(state, 90, players, { clubA: 65, clubB: 65 }, { clubA: 70, clubB: 70 });
    return state;
  };
  const a = run();
  const b = run();
  assert.equal(a.status, "finished");
  assert.equal(a.minute, 90);
  assert.equal(a.homeGoals, b.homeGoals);
  assert.equal(a.awayGoals, b.awayGoals);
  assert.equal(a.passesHome, b.passesHome);
  assert.equal(a.events.length, b.events.length);
  assert.ok(a.events.some((e) => e.type === "kickoff"));
  assert.ok(a.events.some((e) => e.type === "half-time"));
  // Ratings exist on the live state too (PlayerStatsTable reads this).
  const rated = Object.values(a.playerStates);
  assert.equal(rated.length, 22);
  assert.ok(rated.every((ps) => ps.minutesPlayed > 0 && ps.rating > 0));
});

// ---------------------------------------------------------------------------
// Journey 5: save / reload persistence (serialization round-trip; the real
// IndexedDB round-trip is covered by the browser journeys)
// ---------------------------------------------------------------------------
test("save/reload: world survives serialization with career state intact", () => {
  // Mutate like a manager would: custom shape + a completed result on file.
  const saved = structuredClone(world);
  saved.saveId = "journey-save";
  saved.activeTactic.inPossession.customPositions = { 9: { x: 54, y: 79 } };
  const fixture = Object.values(saved.fixtures).find((f) => f.leagueId === "premier-league");
  fixture.status = "completed";
  fixture.result = {
    homeGoals: 2, awayGoals: 1, homeXg: 1.8, awayXg: 0.9,
    scorers: [], cards: [], motmPlayerId: null, playerRatings: {},
    possessionHome: 58, attendance: 40000,
    stats: {},
  };

  // IndexedDB stores structured-cloneable data; JSON is the stricter
  // round-trip (undefined fields drop, numeric keys stringify).
  const reloaded = migrateSaveWorld(JSON.parse(JSON.stringify(saved)));
  assert.equal(reloaded.saveId, "journey-save");
  assert.equal(reloaded.userClubId, USER_CLUB_ID);
  assert.equal(Object.keys(reloaded.clubs).length, 120);
  assert.equal(Object.keys(reloaded.players).length, Object.keys(world.players).length);
  assert.equal(hasCustomPositions(reloaded.activeTactic.inPossession), true, "custom shape reloads");
  assert.deepEqual(resolveShapeCoords(reloaded.activeTactic.inPossession)[9], { x: 54, y: 79 });
  assert.equal(reloaded.fixtures[fixture.id].status, "completed");
  assert.equal(reloaded.fixtures[fixture.id].result.homeGoals, 2);
  // Table reflects the reloaded result.
  const table = computeStandings(reloaded, "premier-league");
  assert.equal(table.find((r) => r.clubId === fixture.homeClubId).points, 3);
  assert.equal(table.find((r) => r.clubId === fixture.awayClubId).played, 1);
});

test("save/reload: an old save missing newer fields is migrated, not crashed", () => {
  const legacy = JSON.parse(JSON.stringify(world));
  delete legacy.competitions;
  delete legacy.activeTactic.setPieces;
  const migrated = migrateSaveWorld(legacy);
  assert.ok(migrated.competitions && typeof migrated.competitions === "object");
  assert.ok(migrated.activeTactic, "tactic survives migration");
  assert.equal(Object.keys(migrated.clubs).length, 120);
});
