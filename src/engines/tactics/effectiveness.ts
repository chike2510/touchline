// ============================================================================
// Tactical Effectiveness (FM27-style) + instruction modifiers.
//
// FM27 replaced the single tactical-familiarity bar with four pillars:
//   1. Player ability      — can these players execute their roles?
//   2. Next-match info     — what do they know about the opponent?
//   3. Buy-in              — do they believe in the plan (morale/personality)?
//   4. Tactical understanding — familiarity, discounted by complexity.
// This module computes those pillars from data Touchline already has, and
// turns every team instruction into numeric modifiers the match engine
// actually consumes — no decorative toggles.
// ============================================================================
import type { ID, Player, PositionCode, RoleCode, TacticSetup } from "@/domain/types";
import { positionFitMultiplier } from "./tacticsEngine";

function clamp(n: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, n));
}

// Attribute profile each role family leans on (1-20 scale inputs).
const ROLE_PROFILE: Record<string, (p: Player) => number> = {
  GK: (p) => (p.attributes.goalkeeping.shotStopping + p.attributes.goalkeeping.reflexes + p.attributes.goalkeeping.handling) / 3,
  SK: (p) => (p.attributes.goalkeeping.sweeping + p.attributes.goalkeeping.distribution + p.attributes.mental.anticipation) / 3,
  CB: (p) => (p.attributes.technical.tackling + p.attributes.technical.marking + p.attributes.mental.positioning) / 3,
  NCB: (p) => (p.attributes.technical.tackling + p.attributes.physical.strength + p.attributes.mental.bravery) / 3,
  BPD: (p) => (p.attributes.technical.passing + p.attributes.mental.composure + p.attributes.technical.tackling) / 3,
  FB: (p) => (p.attributes.physical.pace + p.attributes.technical.crossing + p.attributes.technical.tackling) / 3,
  WB: (p) => (p.attributes.physical.stamina + p.attributes.technical.crossing + p.attributes.physical.pace) / 3,
  IWB: (p) => (p.attributes.technical.passing + p.attributes.mental.decisions + p.attributes.technical.firstTouch) / 3,
  CWB: (p) => (p.attributes.physical.stamina + p.attributes.technical.dribbling + p.attributes.technical.crossing) / 3,
  HB: (p) => (p.attributes.mental.positioning + p.attributes.technical.passing + p.attributes.mental.anticipation) / 3,
  DM: (p) => (p.attributes.technical.tackling + p.attributes.mental.positioning + p.attributes.mental.workRate) / 3,
  DLP: (p) => (p.attributes.technical.passing + p.attributes.mental.vision + p.attributes.mental.composure) / 3,
  RPM: (p) => (p.attributes.technical.passing + p.attributes.physical.stamina + p.attributes.mental.vision) / 3,
  CM: (p) => (p.attributes.technical.passing + p.attributes.mental.workRate + p.attributes.physical.stamina) / 3,
  BWM: (p) => (p.attributes.technical.tackling + p.attributes.mental.aggression + p.attributes.mental.workRate) / 3,
  MEZ: (p) => (p.attributes.technical.dribbling + p.attributes.technical.passing + p.attributes.mental.vision) / 3,
  CAR: (p) => (p.attributes.mental.teamwork + p.attributes.physical.stamina + p.attributes.technical.passing) / 3,
  AP: (p) => (p.attributes.mental.vision + p.attributes.technical.passing + p.attributes.technical.firstTouch) / 3,
  AM: (p) => (p.attributes.technical.dribbling + p.attributes.mental.vision + p.attributes.technical.finishing) / 3,
  SS: (p) => (p.attributes.mental.anticipation + p.attributes.technical.finishing + p.attributes.physical.pace) / 3,
  IF: (p) => (p.attributes.technical.dribbling + p.attributes.technical.finishing + p.attributes.physical.pace) / 3,
  IW: (p) => (p.attributes.technical.dribbling + p.attributes.technical.passing + p.attributes.mental.vision) / 3,
  W: (p) => (p.attributes.physical.pace + p.attributes.technical.crossing + p.attributes.technical.dribbling) / 3,
  AF: (p) => (p.attributes.technical.finishing + p.attributes.physical.pace + p.attributes.mental.anticipation) / 3,
  DLF: (p) => (p.attributes.technical.firstTouch + p.attributes.technical.passing + p.attributes.mental.vision) / 3,
  PF: (p) => (p.attributes.mental.workRate + p.attributes.physical.stamina + p.attributes.technical.finishing) / 3,
  TM: (p) => (p.attributes.physical.strength + p.attributes.technical.heading + p.attributes.technical.firstTouch) / 3,
  CF: (p) => (p.attributes.technical.finishing + p.attributes.technical.dribbling + p.attributes.physical.strength) / 3,
};

/** 0-100: how well this player suits the assigned slot + role. */
export function roleSuitability(player: Player, slot: PositionCode, roleCode?: RoleCode): number {
  const profile = roleCode ? ROLE_PROFILE[roleCode] : undefined;
  const attrScore = profile ? profile(player) : player.currentAbility / 10; // ~1-20
  const fit = positionFitMultiplier(player, slot); // 0.4-1
  const sharpness = 0.85 + player.sharpness / 100 * 0.15;
  return clamp((attrScore / 20) * 100 * fit * sharpness);
}

export function suitabilityLabel(score: number): { label: string; tone: "great" | "good" | "ok" | "poor" } {
  if (score >= 75) return { label: "Natural", tone: "great" };
  if (score >= 60) return { label: "Comfortable", tone: "good" };
  if (score >= 45) return { label: "Capable", tone: "ok" };
  return { label: "Stretched", tone: "poor" };
}

/**
 * 0-100 tactical complexity: how far instructions stray from the balanced
 * defaults. FM27 rule: more complexity = slower to bed in, so understanding
 * is discounted and familiarity grows slower (see growTacticFamiliarity use).
 */
export function tacticalComplexity(t: TacticSetup): number {
  let points = 0;
  const ip = t.inPossession.instructions;
  const oop = t.outOfPossession.instructions;
  if (t.mentality === "very-defensive" || t.mentality === "very-attacking") points += 8;
  else if (t.mentality !== "balanced") points += 4;
  if (ip.tempo !== "normal") points += 6;
  if (ip.passingDirectness === "short" || ip.passingDirectness === "long") points += 8;
  else if (ip.passingDirectness === "direct") points += 4;
  if (ip.width !== "balanced") points += 5;
  if (ip.playThroughBias !== "balanced") points += 6;
  if (ip.buildUpFromBack) points += 6;
  if (ip.creativeFreedom !== "balanced") points += 6;
  if (oop.defensiveLine !== "balanced") points += 6;
  if (oop.defensiveWidth !== "balanced") points += 4;
  if (oop.closingDown !== "own-half") points += 8;
  if (oop.tackling !== "normal") points += 4;
  if (oop.marking === "man") points += 6;
  if (oop.offsideTrap) points += 6;
  if (oop.timeWasting) points += 3;
  if (t.transition.counterPressIntensity !== "normal") points += 6;
  if (t.transition.counterAttackSpeed !== "counter") points += 5;
  if (t.attack.passingFocus !== "mixed") points += 5;
  // Attack duties everywhere = more moving parts.
  const attackDuties = Object.values(t.playerRoles).filter((r) => r.duty === "attack").length;
  points += Math.max(0, attackDuties - 3) * 2;
  return clamp(points);
}

export interface TacticalEffectiveness {
  ability: number;
  nextMatchInfo: number;
  buyIn: number;
  understanding: number;
  overall: number;
  complexity: number;
}

export function computeTacticalEffectiveness(
  tactic: TacticSetup,
  players: Record<ID, Player>,
  opts: { dataAnalysis?: number; scoutingReports?: number } = {}
): TacticalEffectiveness {
  const ids = Object.keys(tactic.playerRoles);
  const xi = ids.map((id) => players[id]).filter((p): p is Player => !!p);
  const complexity = tacticalComplexity(tactic);
  if (xi.length === 0) {
    return { ability: 0, nextMatchInfo: 0, buyIn: 0, understanding: 0, overall: 0, complexity };
  }
  const ability = xi.reduce((acc, p) => {
    const slot = tactic.inPossession.slotAssignments[p.id] ?? p.positions[0]!;
    return acc + roleSuitability(p, slot, tactic.playerRoles[p.id]?.roleCode);
  }, 0) / xi.length;

  // Data-analysis facility (1-20) + scouting volume → how prepared they are.
  const data = opts.dataAnalysis ?? 10;
  const nextMatchInfo = clamp(30 + data * 2.5 + Math.min(20, (opts.scoutingReports ?? 0) * 2));

  const buyIn = xi.reduce((acc, p) => {
    const personality = (p.personality.professionalism + p.personality.pressureResistance) / 2; // 1-20
    return acc + clamp(p.morale * 0.7 + personality * 1.5);
  }, 0) / xi.length;

  const understanding = clamp(tactic.familiarity * (1 - complexity / 250));

  const overall = clamp(ability * 0.35 + understanding * 0.3 + buyIn * 0.2 + nextMatchInfo * 0.15);
  return {
    ability: Math.round(ability), nextMatchInfo: Math.round(nextMatchInfo),
    buyIn: Math.round(buyIn), understanding: Math.round(understanding),
    overall: Math.round(overall), complexity: Math.round(complexity),
  };
}

// ---- Instruction modifiers consumed by the match engine ----------------------

export interface InstructionModifiers {
  possession: number;      // multiplier on possession score
  chanceRate: number;      // multiplier on chance creation
  chanceQuality: number;   // multiplier on xG per chance
  suppressOpponent: number;// multiplier on opponent chance rate (press/line/marking)
  opponentQuality: number; // multiplier on opponent xG (high line = beaten worse)
  fatigueRate: number;
  foulRate: number;
  passAccuracy: number;    // additive delta to success rate
  passVolume: number;      // multiplier on passes per minute
  setPieceRate: number;    // share of chances that become corners/FKs
}

export function instructionModifiers(t: TacticSetup): InstructionModifiers {
  const ip = t.inPossession.instructions;
  const oop = t.outOfPossession.instructions;
  const m: InstructionModifiers = {
    possession: 1, chanceRate: 1, chanceQuality: 1, suppressOpponent: 1,
    opponentQuality: 1, fatigueRate: 1, foulRate: 1, passAccuracy: 0,
    passVolume: 1, setPieceRate: 1,
  };

  // Tempo: fast = more chances, worse accuracy, more fatigue.
  if (ip.tempo === "fast") { m.chanceRate *= 1.15; m.passAccuracy -= 0.04; m.fatigueRate *= 1.15; m.passVolume *= 1.15; }
  if (ip.tempo === "slow") { m.chanceRate *= 0.88; m.passAccuracy += 0.04; m.fatigueRate *= 0.9; m.possession *= 1.04; m.passVolume *= 0.85; }

  // Passing directness: short keeps ball, long creates quicker but looser chances.
  if (ip.passingDirectness === "short") { m.possession *= 1.08; m.passAccuracy += 0.05; m.chanceRate *= 0.94; m.chanceQuality *= 1.05; }
  if (ip.passingDirectness === "direct") { m.possession *= 0.96; m.chanceRate *= 1.08; m.passAccuracy -= 0.03; }
  if (ip.passingDirectness === "long") { m.possession *= 0.9; m.chanceRate *= 1.12; m.chanceQuality *= 0.9; m.passAccuracy -= 0.07; m.setPieceRate *= 1.2; }

  // Width: wide stretches (more crossing chances), narrow congests centre.
  if (ip.width === "wide") { m.chanceRate *= 1.06; m.setPieceRate *= 1.25; m.possession *= 0.98; }
  if (ip.width === "narrow") { m.possession *= 1.05; m.chanceQuality *= 1.04; m.chanceRate *= 0.96; }

  if (ip.playThroughBias !== "balanced") { m.chanceRate *= 1.04; m.possession *= 0.99; }
  if (ip.buildUpFromBack) { m.possession *= 1.05; m.passAccuracy += 0.03; m.chanceRate *= 0.97; }
  if (ip.creativeFreedom === "expressive") { m.chanceQuality *= 1.1; m.passAccuracy -= 0.04; m.chanceRate *= 1.05; }
  if (ip.creativeFreedom === "disciplined") { m.chanceQuality *= 0.94; m.passAccuracy += 0.04; m.suppressOpponent *= 0.96; }

  // Final third.
  if (t.attack.finalThirdShooting === "shoot-on-sight") { m.chanceRate *= 1.18; m.chanceQuality *= 0.78; }
  if (t.attack.finalThirdShooting === "work-into-box") { m.chanceRate *= 0.85; m.chanceQuality *= 1.22; }
  if (t.attack.finalThirdRunning === "through-balls") { m.chanceQuality *= 1.1; m.passAccuracy -= 0.02; }
  if (t.attack.finalThirdRunning === "run-at-defence") { m.chanceRate *= 1.06; m.foulRate *= 0.9; m.setPieceRate *= 1.15; }
  if (t.attack.finalThirdCrossing === "early-crosses") { m.setPieceRate *= 1.3; m.chanceRate *= 1.04; }
  if (t.attack.finalThirdCrossing === "look-for-overlap") { m.chanceQuality *= 1.06; m.fatigueRate *= 1.05; }
  if (t.attack.passingFocus === "both-flanks") m.setPieceRate *= 1.15;
  if (t.attack.passingFocus === "centre") m.chanceQuality *= 1.05;
  if (t.attack.goalkeeperDistribution === "short") { m.possession *= 1.03; m.passAccuracy += 0.02; }
  if (t.attack.goalkeeperDistribution === "long") { m.possession *= 0.95; m.chanceRate *= 1.05; }

  // Out of possession.
  if (oop.defensiveLine === "high") { m.suppressOpponent *= 0.88; m.opponentQuality *= 1.18; m.possession *= 1.03; }
  if (oop.defensiveLine === "deep") { m.suppressOpponent *= 1.08; m.opponentQuality *= 0.85; m.possession *= 0.96; }
  if (oop.defensiveWidth === "narrow") { m.suppressOpponent *= 0.95; m.opponentQuality *= 0.95; }
  if (oop.defensiveWidth === "wide") { m.suppressOpponent *= 1.05; }
  if (oop.closingDown === "all-over") { m.suppressOpponent *= 0.85; m.possession *= 1.04; m.fatigueRate *= 1.25; m.foulRate *= 1.3; }
  if (oop.closingDown === "sit-back") { m.suppressOpponent *= 1.1; m.opponentQuality *= 0.9; m.fatigueRate *= 0.85; m.foulRate *= 0.8; }
  if (oop.tackling === "committed") { m.suppressOpponent *= 0.94; m.foulRate *= 1.6; }
  if (oop.tackling === "cautious") { m.suppressOpponent *= 1.04; m.foulRate *= 0.6; }
  if (oop.marking === "man") { m.suppressOpponent *= 0.94; m.fatigueRate *= 1.1; m.opponentQuality *= 1.05; }
  if (oop.offsideTrap) { m.suppressOpponent *= 0.94; m.opponentQuality *= 1.12; }
  if (oop.timeWasting) { m.chanceRate *= 0.85; m.suppressOpponent *= 0.92; m.fatigueRate *= 0.9; }

  // Transition.
  if (t.transition.counterPressIntensity === "committed") { m.suppressOpponent *= 0.92; m.possession *= 1.03; m.fatigueRate *= 1.15; m.foulRate *= 1.2; }
  if (t.transition.counterPressIntensity === "cautious") { m.suppressOpponent *= 1.05; m.fatigueRate *= 0.92; }
  if (t.transition.counterAttackSpeed === "fast-break") { m.chanceRate *= 1.12; m.chanceQuality *= 1.05; m.possession *= 0.96; }
  if (t.transition.counterAttackSpeed === "hold-shape") { m.chanceRate *= 0.9; m.suppressOpponent *= 0.94; m.possession *= 1.03; }
  if (t.transition.transitionDirectness === "long" || t.transition.transitionDirectness === "direct") m.chanceRate *= 1.05;
  if (t.transition.transitionDirectness === "short") m.possession *= 1.03;

  return m;
}

/** Plain-English effect line for UI — honest about trade-offs. */
export function describeModifiers(m: InstructionModifiers): string {
  const pct = (v: number) => `${v >= 1 ? "+" : ""}${Math.round((v - 1) * 100)}%`;
  return `Chances ${pct(m.chanceRate)} · chance quality ${pct(m.chanceQuality)} · possession ${pct(m.possession)} · opponent chances ${pct(m.suppressOpponent)} · fatigue ${pct(m.fatigueRate)}`;
}

// ---- Team talks & shouts -------------------------------------------------------

export type TeamTalkId = "calm" | "demand-more" | "believe" | "no-pressure" | "fire-up";
export const TEAM_TALKS: { id: TeamTalkId; label: string; blurb: string }[] = [
  { id: "calm", label: "Stay calm, play our game", blurb: "Settles nervous players; professionals respond best." },
  { id: "demand-more", label: "I expect more from you", blurb: "Demanding — lifts driven players, can rattle fragile ones." },
  { id: "believe", label: "I believe in this group", blurb: "Trust talk — boosts buy-in across the dressing room." },
  { id: "no-pressure", label: "No pressure, enjoy it", blurb: "Takes the weight off; helps underdogs, dulls favourites." },
  { id: "fire-up", label: "Get out there and fight", blurb: "Aggressive — big-game players rise, temperamental ones may boil over." },
];

/** Morale delta per player from a team talk, by personality. */
export function teamTalkDelta(talk: TeamTalkId, p: Player): number {
  const traits = p.personality.traits;
  const pressure = p.personality.pressureResistance; // 1-20
  const professionalism = p.personality.professionalism;
  switch (talk) {
    case "calm": return 2 + (professionalism - 10) / 5;
    case "demand-more": return traits.includes("ambitious") || traits.includes("model-professional") ? 5 : pressure < 8 ? -3 : 1;
    case "believe": return 3 + (traits.includes("loyal") || traits.includes("team-player") ? 2 : 0);
    case "no-pressure": return pressure < 10 ? 4 : -1;
    case "fire-up": return traits.includes("big-game-player") || traits.includes("leader") ? 6 : traits.includes("temperamental") ? -2 : 2;
  }
}

export type ShoutId = "encourage" | "demand-more" | "concentrate";
export const SHOUTS: { id: ShoutId; label: string; blurb: string; boost: number }[] = [
  { id: "encourage", label: "Encourage", blurb: "Positive — small morale lift, safest shout.", boost: 3 },
  { id: "demand-more", label: "Demand more", blurb: "Bigger lift if winning/drawing, backfires when losing badly.", boost: 5 },
  { id: "concentrate", label: "Concentrate!", blurb: "Defensive focus — suppresses opponent chances briefly.", boost: 2 },
];
