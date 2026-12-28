// Style fingerprint harness — same two EQUAL teams, only the tactical
// style differs. Run from repo root:
//   node --experimental-strip-types --loader ./scripts/alias-loader.mjs scripts/sim-styles.mjs [matchesPerMatchup]
// Home/away swapped every other match and venue neutral, so any edge in
// the table is the style, not home advantage or player quality.
import { buildTacticFromStyle } from "../src/engines/tactics/aiTactics.ts";
import { initMatchState, simulateToMinute } from "../src/engines/match/matchEngine.ts";

const MATCHES = Number(process.argv[2] ?? 60);
const SLOTS = ["GK", "LB", "CB", "CB", "RB", "CM", "CDM", "CM", "LW", "ST", "RW"];

function makePlayer(id, clubId, position) {
  const attr = (v) => v;
  const group = (keys, v) => Object.fromEntries(keys.map((k) => [k, attr(v)]));
  return {
    id, firstName: "Sim", lastName: id, nationality: "ENG", dateOfBirth: "2000-01-01",
    height_cm: 182, weight_kg: 78, foot: "right",
    positions: [position], positionFamiliarity: { [position]: 20 },
    attributes: {
      technical: group(["passing","dribbling","firstTouch","finishing","crossing","heading","marking","tackling","longShots","freeKicks","penalties","setPieceDelivery"], 13),
      mental: group(["vision","composure","decisions","anticipation","positioning","concentration","workRate","teamwork","leadership","aggression","bravery","determination"], 13),
      physical: { ...group(["pace","acceleration","stamina","strength","agility","balance","jumping","naturalFitness"], 13), injuryProneness: 8 },
      goalkeeping: group(["handling","reflexes","shotStopping","aerialCommand","distribution","oneOnOnes","sweeping"], position === "GK" ? 14 : 5),
    },
    personality: { traits: ["team-player"], professionalism: 13, ambition: 13, loyalty: 13, pressureResistance: 13, sociability: 13, controversyTendency: 5 },
    traits: [], currentAbility: 130, potentialAbility: 140, form: 0, morale: 70,
    fatigue: 0, sharpness: 90, injuryStatus: null, suspension: null,
    clubId, nationalTeamId: null, contract: null, careerHistory: [],
    seasonStats: { appearances: 0, starts: 0, goals: 0, assists: 0, minutesPlayed: 0, yellowCards: 0, redCards: 0, averageRating: 0, cleanSheets: 0, motmAwards: 0, shots: 0, shotsOnTarget: 0 },
    isYouthProduct: false, isRegen: true, faceSeed: id,
  };
}

function makeTeam(clubId, styleId) {
  const xi = SLOTS.map((_, i) => `${clubId}-p${i}`);
  const players = {};
  SLOTS.forEach((pos, i) => { players[xi[i]] = makePlayer(xi[i], clubId, pos); });
  const tactic = buildTacticFromStyle(styleId, "4-3-3", xi);
  tactic.familiarity = 70;
  return { setup: { clubId, tactic, startingXI: xi, bench: [], substitutesUsed: 0, maxSubstitutions: 5 }, players };
}

const REFEREE = { id: "ref", firstName: "Sim", lastName: "Ref", nationality: "ENG", strictness: 50, advantagePlay: 50, homeBias: 0, consistency: 70 };

function blankAgg() {
  return {
    poss: 0, passes: 0, passAcc: 0, shots: 0, sot: 0, xg: 0, goals: 0, corners: 0, fouls: 0,
    wins: 0, draws: 0, xt: 0,
    // expanded stats (present once engine records them; guarded below)
    bigChances: 0, freeKicks: 0, offsides: 0, tackles: 0, tacklesWon: 0, interceptions: 0,
    clearances: 0, blocks: 0, saves: 0, crosses: 0, crossesCompleted: 0, longBalls: 0,
    finalThirdEntries: 0, boxTouches: 0, dribbles: 0, dribblesCompleted: 0,
    duelsWon: 0, duelsTotal: 0, aerialWon: 0, aerialTotal: 0, errorsLeadingToShot: 0, yellows: 0, reds: 0,
  };
}

function addSide(agg, state, side) {
  const H = side === "home";
  const g = (h, a) => (H ? h : a);
  const ticks = state.possessionHomeTicks + state.possessionAwayTicks || 1;
  agg.poss += (g(state.possessionHomeTicks, state.possessionAwayTicks) / ticks) * 100;
  agg.passes += g(state.passesHome, state.passesAway);
  const att = g(state.passesHome, state.passesAway);
  agg.passAcc += att ? (g(state.passesCompletedHome, state.passesCompletedAway) / att) * 100 : 0;
  agg.shots += g(state.shotsHome, state.shotsAway);
  agg.sot += g(state.shotsOnTargetHome, state.shotsOnTargetAway);
  agg.xg += g(state.homeXg, state.awayXg);
  agg.xt += g(state.homeXt, state.awayXt);
  agg.goals += g(state.homeGoals, state.awayGoals);
  agg.corners += g(state.cornersHome, state.cornersAway);
  agg.fouls += g(state.foulsHome, state.foulsAway);
  const gf = g(state.homeGoals, state.awayGoals), ga = g(state.awayGoals, state.homeGoals);
  if (gf > ga) agg.wins += 1; else if (gf === ga) agg.draws += 1;
  const s = state.stats?.[side];
  if (s) {
    for (const k of ["bigChances","freeKicks","offsides","tackles","tacklesWon","interceptions","clearances","blocks","saves","crosses","crossesCompleted","longBalls","finalThirdEntries","boxTouches","dribbles","dribblesCompleted","duelsWon","duelsTotal","aerialWon","aerialTotal","errorsLeadingToShot","yellows","reds"]) {
      agg[k] += s[k] ?? 0;
    }
  }
}

function runMatchup(styleA, styleB, matches) {
  const aggA = blankAgg(), aggB = blankAgg();
  for (let i = 0; i < matches; i++) {
    const aHome = i % 2 === 0;
    const teamA = makeTeam("clubA", styleA);
    const teamB = makeTeam("clubB", styleB);
    const players = { ...teamA.players, ...teamB.players };
    const home = aHome ? teamA.setup : teamB.setup;
    const away = aHome ? teamB.setup : teamA.setup;
    const state = initMatchState(home, away, {
      fixtureId: `sim-${i}`, weather: "clear", referee: REFEREE,
      isNeutralVenue: true, homeAdvantageStrength: 0,
    }, 12345 + i * 977, players);
    simulateToMinute(state, 90, players, { clubA: 65, clubB: 65 }, { clubA: 70, clubB: 70 });
    addSide(aggA, state, aHome ? "home" : "away");
    addSide(aggB, state, aHome ? "away" : "home");
  }
  const avg = (agg) => Object.fromEntries(Object.entries(agg).map(([k, v]) => [k, v / matches]));
  return { a: avg(aggA), b: avg(aggB), matches };
}

const MATCHUPS = [
  ["control-possession", "direct-counter-attack"],
  ["tiki-taka", "route-one"],
  ["gegenpress", "park-the-bus"],
  ["wing-play", "clean-slate"],
  ["clean-slate", "clean-slate"],
  ["control-possession", "gegenpress"],
];

const f = (n, d = 1) => n.toFixed(d);
for (const [styleA, styleB] of MATCHUPS) {
  const { a, b, matches } = runMatchup(styleA, styleB, MATCHES);
  console.log(`\n=== ${styleA} vs ${styleB} (${matches} matches, equal teams) ===`);
  console.log(`poss%      ${f(a.poss)} vs ${f(b.poss)}`);
  console.log(`passes     ${f(a.passes, 0)} (${f(a.passAcc, 0)}%) vs ${f(b.passes, 0)} (${f(b.passAcc, 0)}%)`);
  console.log(`shots/SOT  ${f(a.shots)}/${f(a.sot)} vs ${f(b.shots)}/${f(b.sot)}   bigCh ${f(a.bigChances)} vs ${f(b.bigChances)}`);
  console.log(`xG/goals   ${f(a.xg, 2)}/${f(a.goals, 2)} vs ${f(b.xg, 2)}/${f(b.goals, 2)}   xT ${f(a.xt, 2)} vs ${f(b.xt, 2)}`);
  console.log(`corners/FK ${f(a.corners)}/${f(a.freeKicks)} vs ${f(b.corners)}/${f(b.freeKicks)}   crosses ${f(a.crosses)} vs ${f(b.crosses)}  longBalls ${f(a.longBalls, 0)} vs ${f(b.longBalls, 0)}`);
  console.log(`tackles    ${f(a.tackles)}/${f(a.tacklesWon)}w vs ${f(b.tackles)}/${f(b.tacklesWon)}w  interc ${f(a.interceptions)} vs ${f(b.interceptions)}  fouls ${f(a.fouls)} vs ${f(b.fouls)}`);
  console.log(`clear/blk  ${f(a.clearances)}/${f(a.blocks)} vs ${f(b.clearances)}/${f(b.blocks)}  saves ${f(a.saves)} vs ${f(b.saves)}`);
  console.log(`F3 entries ${f(a.finalThirdEntries, 0)} vs ${f(b.finalThirdEntries, 0)}  boxTouch ${f(a.boxTouches)} vs ${f(b.boxTouches)}  dribbles ${f(a.dribbles)}/${f(a.dribblesCompleted)} vs ${f(b.dribbles)}/${f(b.dribblesCompleted)}`);
  console.log(`duels%     ${a.duelsTotal ? f(a.duelsWon / a.duelsTotal * 100, 0) : "-"} vs ${b.duelsTotal ? f(b.duelsWon / b.duelsTotal * 100, 0) : "-"}  aerial% ${a.aerialTotal ? f(a.aerialWon / a.aerialTotal * 100, 0) : "-"} vs ${b.aerialTotal ? f(b.aerialWon / b.aerialTotal * 100, 0) : "-"}  offsides ${f(a.offsides)} vs ${f(b.offsides)}  errors ${f(a.errorsLeadingToShot, 2)} vs ${f(b.errorsLeadingToShot, 2)}`);
  console.log(`W-D-L      ${f(a.wins * 100, 0)}%-${f(a.draws * 100, 0)}%-${f((1 - a.wins - a.draws) * 100, 0)}% (A perspective)`);
}
