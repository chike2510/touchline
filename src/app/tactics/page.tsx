"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useGameStore } from "@/state/gameStore";
import { Card, CardHeader } from "@/components/ui/Card";
import { FormationPitch, caToOverall } from "@/components/tactics/FormationPitch";
import { LeveledSlider } from "@/components/tactics/LeveledSlider";
import { Info, Star, X } from "lucide-react";
import {
  hasCustomPositions, orderAssignments, resolveShapeCoords, type PitchCoord,
} from "@/engines/tactics/positionCoords";
import {
  FORMATION_SLOTS, FORMATION_CATEGORY, buildTacticFromStyle, pickAutoLineup,
  remapOutOfPossessionFormation, reshapeTactic,
} from "@/engines/tactics/aiTactics";
import { ROLE_CATALOG, rolesForSlot } from "@/engines/tactics/roles";
import type { RoleDefinition } from "@/engines/tactics/roles";
import { TACTICAL_STYLES, STYLE_ORDER } from "@/engines/tactics/styles";
import type {
  ID, Player, PositionCode, RoleCode, RoleDuty, SetPieceRoutine, TacticSetup,
} from "@/domain/types";
import {
  computeTacticalEffectiveness, describeModifiers, instructionModifiers,
  shapeSuitability, styleCoherence, suitabilityLabel,
} from "@/engines/tactics/effectiveness";

const FORMATIONS = Object.keys(FORMATION_SLOTS);
const MENTALITIES: TacticSetup["mentality"][] = ["very-defensive", "defensive", "balanced", "attacking", "very-attacking"];
const TOP_TABS = ["Overview", "Formation", "Instructions", "Player", "Set Pieces", "Penalties", "Captains", "Match Plans"] as const;
type TopTab = (typeof TOP_TABS)[number];
const DUTY_ABBR: Record<RoleDuty, string> = { defend: "De", support: "Su", attack: "At", automatic: "Au" };

// Plain-English bullet summaries for the left-column cards. These read off
// the same authentic discrete fields the sliders on the right edit — there's
// no separate "summary" data, just a different presentation of it. Wording
// is an approximation of the reference mockup's phrasing where our field set
// doesn't line up 1:1 (e.g. we don't model a distinct "overlap side" or "play
// for set pieces" flag).
function describeInPossession(t: TacticSetup): string[] {
  const out: string[] = [];
  const { passingDirectness, width, buildUpFromBack, playThroughBias } = t.inPossession.instructions;
  if (passingDirectness === "short") out.push("Shorter Passing");
  if (passingDirectness === "long") out.push("Longer Passing");
  if (passingDirectness === "direct") out.push("Direct Passing");
  if (t.attack.finalThirdRunning === "through-balls") out.push("Pass Into Space");
  if (t.attack.finalThirdRunning === "run-at-defence") out.push("Run At Defence");
  if (buildUpFromBack) out.push("Play Out Of Defence");
  if (t.attack.finalThirdShooting === "work-into-box") out.push("Work Ball Into Box");
  if (t.attack.finalThirdShooting === "shoot-on-sight") out.push("Shoot On Sight");
  if (playThroughBias !== "balanced") out.push(`Focus Play Down The ${playThroughBias[0]!.toUpperCase()}${playThroughBias.slice(1)}`);
  if (width === "wide") out.push("Work The Ball Wide");
  if (width === "narrow") out.push("Play Narrow");
  if (t.inPossession.instructions.tempo === "fast") out.push("Slightly Higher Tempo");
  if (t.inPossession.instructions.tempo === "slow") out.push("Slightly Lower Tempo");
  return out.length ? out : ["Balanced approach"];
}

function describeTransition(t: TacticSetup): string[] {
  const out: string[] = [];
  const { counterPressIntensity, counterAttackSpeed, transitionDirectness } = t.transition;
  out.push(counterAttackSpeed === "fast-break" ? "Fast Break" : counterAttackSpeed === "counter" ? "Counter" : "Hold Shape");
  if (counterPressIntensity === "committed") out.push("Counter-Press");
  if (transitionDirectness === "short") out.push("Take Short Kicks");
  if (transitionDirectness === "direct" || transitionDirectness === "long") out.push("Distribute Long");
  return out;
}

function describeOutOfPossession(t: TacticSetup): string[] {
  const out: string[] = [];
  const { defensiveLine, closingDown, tackling, offsideTrap, marking } = t.outOfPossession.instructions;
  if (defensiveLine === "high") out.push("Higher Defensive Line");
  if (defensiveLine === "deep") out.push("Deeper Defensive Line");
  if (closingDown === "all-over") out.push("High Press");
  if (closingDown === "sit-back") out.push("Sit Back");
  if (tackling === "committed") out.push("Much More Often");
  if (marking === "man") out.push("Man Marking");
  if (offsideTrap) out.push("Offside Trap");
  if (t.attack.goalkeeperDistribution !== "short") out.push("Prevent Short GK Distribution");
  return out.length ? out : ["Balanced shape"];
}

function fluidityLabel(t: TacticSetup): string {
  const cf = t.inPossession.instructions.creativeFreedom;
  return cf === "expressive" ? "Flexible" : cf === "disciplined" ? "Structured" : "Balanced";
}

function intensityScore(t: TacticSetup): number {
  const map3 = (v: string, low: string, mid: string) => (v === low ? 15 : v === mid ? 55 : 90);
  const closing = map3(t.outOfPossession.instructions.closingDown, "sit-back", "own-half");
  const tackling = map3(t.outOfPossession.instructions.tackling, "cautious", "normal");
  const press = map3(t.transition.counterPressIntensity, "cautious", "normal");
  return Math.round((closing + tackling + press) / 3);
}

export default function TacticsPage() {
  const world = useGameStore((s) => s.world);
  const mutateWorld = useGameStore((s) => s.mutateWorld);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [topTab, setTopTab] = useState<TopTab>("Overview");
  const [creatingTactic, setCreatingTactic] = useState(false);
  const [changingFormation, setChangingFormation] = useState(false);
  const [pitchPhase, setPitchPhase] = useState<"in" | "out">("in");
  // Sliding tab underline: measured from the active tab so it stretches
  // toward the next tab and settles with a small overshoot.
  const tabBarRef = useRef<HTMLDivElement>(null);
  const [tabIndicator, setTabIndicator] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const bar = tabBarRef.current;
      const activeEl = bar?.querySelector<HTMLElement>('[data-tab-active="true"]');
      if (bar && activeEl) setTabIndicator({ left: activeEl.offsetLeft, width: activeEl.offsetWidth });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [topTab, world]);

  const club = world?.clubs[world.userClubId];
  const tactic = world?.activeTactic;

  const inSlots = tactic ? FORMATION_SLOTS[tactic.inPossession.formation] ?? FORMATION_SLOTS["4-3-3"]! : [];
  const inCoords = tactic ? resolveShapeCoords(tactic.inPossession) : [];
  const inAssignments = useMemo(
    () => (tactic ? orderAssignments(inSlots, tactic.inPossession.slotAssignments) : []),
    [tactic, inSlots]
  );
  const roleLabels = useMemo(
    () => inAssignments.map((id) => {
      if (!id || !tactic) return undefined;
      const role = tactic.playerRoles[id];
      if (!role) return undefined;
      return `${ROLE_CATALOG[role.roleCode].shortLabel}-${DUTY_ABBR[role.duty]}`;
    }),
    [inAssignments, tactic]
  );

  const outSlots = tactic ? FORMATION_SLOTS[tactic.outOfPossession.formation] ?? FORMATION_SLOTS["4-3-3"]! : [];
  const outCoords = tactic ? resolveShapeCoords(tactic.outOfPossession) : [];
  const outAssignments = useMemo(
    () => (tactic ? orderAssignments(outSlots, tactic.outOfPossession.slotAssignments) : []),
    [tactic, outSlots]
  );

  const suitability = inAssignments.map((id) => {
    if (!id || !world || !tactic) return undefined;
    const pl = world.players[id];
    return pl ? shapeSuitability(pl, tactic.inPossession, tactic.playerRoles[id]?.roleCode) : undefined;
  });
  const outSuitability = outAssignments.map((id) => {
    if (!id || !world || !tactic) return undefined;
    const pl = world.players[id];
    return pl ? shapeSuitability(pl, tactic.outOfPossession, tactic.playerRoles[id]?.roleCode) : undefined;
  });
  const inCustom = tactic ? hasCustomPositions(tactic.inPossession) : false;
  const outCustom = tactic ? hasCustomPositions(tactic.outOfPossession) : false;
  const pitchCustom = pitchPhase === "in" ? inCustom : outCustom;
  const assignedIds = new Set(inAssignments.filter((a): a is string => !!a));
  const bench = (club?.squadIds ?? []).filter((id) => !assignedIds.has(id));
  const startingXI = inAssignments.filter((a): a is string => !!a);

  if (!world || !club || !tactic) {
    return <p className="px-4 py-6 text-sm text-ink-500">No save loaded.</p>;
  }

  function updateTactic(patch: Partial<TacticSetup>, familiarityDelta = -3) {
    mutateWorld((w) => {
      w.activeTactic = { ...w.activeTactic, ...patch, familiarity: Math.max(0, Math.min(100, w.activeTactic.familiarity + familiarityDelta)) };
    });
  }

  function updateSetPieces(patch: Partial<TacticSetup["setPieces"]>) {
    updateTactic({ setPieces: { ...tactic!.setPieces, ...patch } }, 0);
  }

  function handleAssign(slotIndex: number, playerId: string) {
    const newAssignments = [...inAssignments];
    const priorIndex = newAssignments.indexOf(playerId);
    if (priorIndex !== -1) newAssignments[priorIndex] = null;
    newAssignments[slotIndex] = playerId;

    const newInSlots: Record<ID, PositionCode> = {};
    const newRoles: TacticSetup["playerRoles"] = {};
    newAssignments.forEach((id, i) => {
      if (!id) return;
      const slot = inSlots[i]!;
      newInSlots[id] = slot;
      const existingRole = tactic!.playerRoles[id];
      const roleValid = existingRole && ROLE_CATALOG[existingRole.roleCode].slots.includes(slot);
      newRoles[id] = roleValid ? existingRole! : { roleCode: rolesForSlot(slot)[0]?.code ?? "CM", duty: "support" };
    });
    const orderedXI = newAssignments.filter((id): id is string => !!id);
    const newOutSlots = remapOutOfPossessionFormation(orderedXI, tactic!.inPossession.formation, tactic!.outOfPossession.formation);

    updateTactic({
      inPossession: { ...tactic!.inPossession, slotAssignments: newInSlots },
      outOfPossession: { ...tactic!.outOfPossession, slotAssignments: newOutSlots },
      playerRoles: newRoles,
    }, -2);
    setSelectedSlot(null);
  }

  function handleRoleChange(playerId: string, roleCode: RoleCode) {
    const duties = ROLE_CATALOG[roleCode].duties;
    const duty: RoleDuty = duties.includes("support") ? "support" : duties[0]!;
    updateTactic({ playerRoles: { ...tactic!.playerRoles, [playerId]: { roleCode, duty } } }, -1);
  }

  function handleDutyChange(playerId: string, duty: RoleDuty) {
    const role = tactic!.playerRoles[playerId];
    if (!role) return;
    updateTactic({ playerRoles: { ...tactic!.playerRoles, [playerId]: { ...role, duty } } }, -1);
  }

  function handleOutOfPossessionFormationChange(formation: string) {
    const newOutSlots = remapOutOfPossessionFormation(startingXI, tactic!.inPossession.formation, formation);
    updateTactic({ outOfPossession: { ...tactic!.outOfPossession, formation, slotAssignments: newOutSlots, customPositions: undefined } }, -2);
  }

  // Manually dragged positions, per phase shape. The custom spot belongs
  // to the slot (whoever fills it stands there); changing formation clears
  // customs via reshapeTactic. Small familiarity cost — a bespoke shape
  // takes drilling, and complexity rises too (see effectiveness.ts).
  function handlePositionChange(phase: "in" | "out", slotIndex: number, coord: PitchCoord) {
    if (phase === "in") {
      updateTactic({
        inPossession: {
          ...tactic!.inPossession,
          customPositions: { ...tactic!.inPossession.customPositions, [slotIndex]: coord },
        },
      }, -1);
    } else {
      updateTactic({
        outOfPossession: {
          ...tactic!.outOfPossession,
          customPositions: { ...tactic!.outOfPossession.customPositions, [slotIndex]: coord },
        },
      }, -1);
    }
  }

  function handleResetPositions(phase: "in" | "out") {
    if (phase === "in") {
      updateTactic({ inPossession: { ...tactic!.inPossession, customPositions: undefined } }, 0);
    } else {
      updateTactic({ outOfPossession: { ...tactic!.outOfPossession, customPositions: undefined } }, 0);
    }
  }

  function handleInPossessionFormationChange(formation: string) {
    // Re-pick the XI for the NEW shape (best fit per slot) instead of
    // index-mapping the old XI into it — 4-3-3 -> 3-5-2 previously left
    // the left-back as a centre-back and a winger as a wing-back by
    // accident of ordering. reshapeTactic already applies the -30
    // familiarity hit; don't apply it twice.
    const { startingXI: freshXI } = pickAutoLineup(club!.squadIds, world!.players, formation);
    const reshaped = reshapeTactic(tactic!, formation, freshXI);
    updateTactic({
      inPossession: reshaped.inPossession,
      outOfPossession: reshaped.outOfPossession,
      playerRoles: reshaped.playerRoles,
      familiarity: reshaped.familiarity,
    }, 0);
    setSelectedSlot(null);
    setChangingFormation(false);
  }

  function setCaptain(playerId: string) {
    mutateWorld((w) => { w.clubs[w.userClubId]!.captainId = playerId; });
  }

  // Apply a team play style to the CURRENT tactic: mentality + every
  // instruction bundle, formation/roles/custom positions untouched.
  // Tweaking instructions afterwards fades the coherence bonus and the
  // UI labels the identity "Custom".
  function handleApplyStyle(styleId: TacticSetup["tacticalStyleId"]) {
    const d = TACTICAL_STYLES[styleId].defaults;
    updateTactic({
      tacticalStyleId: styleId,
      mentality: d.mentality,
      inPossession: { ...tactic!.inPossession, instructions: { ...d.inPossession } },
      outOfPossession: { ...tactic!.outOfPossession, instructions: { ...d.outOfPossession } },
      attack: { ...d.attack },
      transition: { ...d.transition },
    }, -6);
  }

  function handleCreateTactic(styleId: TacticSetup["tacticalStyleId"], formation: string) {
    const { startingXI: freshXI } = pickAutoLineup(club!.squadIds, world!.players, formation);
    const fresh = buildTacticFromStyle(styleId, formation, freshXI, tactic!.name);
    mutateWorld((w) => {
      w.activeTactic = fresh;
      w.savedTactics = [...w.savedTactics, fresh];
    });
    setCreatingTactic(false);
    setTopTab("Overview");
  }

  const effectiveness = computeTacticalEffectiveness(tactic, world.players, {
    dataAnalysis: club.facilities.dataAnalysis,
    scoutingReports: Object.keys(world.scoutingReports).length,
  });
  const modifiers = instructionModifiers(tactic);
  const style = TACTICAL_STYLES[tactic.tacticalStyleId];
  const coherence = styleCoherence(tactic);
  const isCustomStyle = coherence < 0.999;
  const selectedPlayerId = selectedSlot !== null ? inAssignments[selectedSlot] : null;
  const selectedRole = selectedPlayerId ? tactic.playerRoles[selectedPlayerId] : null;
  const intensity = intensityScore(tactic);

  return (
    <div className="flex flex-col gap-3 py-3 land:gap-2 land:py-1">
      <div className="glass-panel flex flex-wrap items-center gap-3 rounded-card px-4 py-3 land:hidden">
        <div className="w-full min-w-0 sm:w-auto sm:flex-1">
          <h1 className="font-display text-xl leading-tight text-ink-100">Tactics</h1>
          <p className="truncate text-xs text-ink-500">{style.label} · {tactic.inPossession.formation} → {tactic.outOfPossession.formation} · {tactic.mentality.replace(/-/g, " ")}</p>
        </div>
        <div className="text-right">
          <p className="text-[10px] uppercase tracking-wide text-ink-500">Tactical Effectiveness</p>
          <p className="font-data text-2xl font-bold leading-none text-positive-500">{effectiveness.overall}</p>
        </div>
        <button onClick={() => setChangingFormation(true)} className="rounded-card bg-gradient-to-r from-accent-500 to-accent-600 px-4 py-2 text-sm font-semibold text-white shadow-glow tl-press">Formation</button>
        <button onClick={() => setCreatingTactic(true)} className="rounded-card border border-navy-600 px-4 py-2 text-sm font-semibold text-ink-200 tl-press">New tactic</button>
      </div>
      <div ref={tabBarRef} className="relative flex gap-1 overflow-x-auto border-b border-navy-700">
        {TOP_TABS.map((t) => (
          <button
            key={t}
            data-tab-active={topTab === t}
            onClick={() => setTopTab(t)}
            className={`tl-press min-h-[44px] shrink-0 px-3.5 py-2.5 text-sm land:min-h-[40px] land:py-2 ${
              topTab === t ? "font-medium text-ink-100" : "text-ink-500"
            }`}
          >
            {t}
          </button>
        ))}
        <span
          aria-hidden
          className="tl-indicator pointer-events-none absolute bottom-0 left-0 h-[2px] rounded-full bg-accent-500 shadow-glow"
          style={{
            width: tabIndicator?.width ?? 0,
            opacity: tabIndicator ? 1 : 0,
            transform: `translateX(${tabIndicator?.left ?? 0}px)`,
          }}
        />
      </div>

      <div key={topTab} className="tl-tab-in">
      {topTab === "Overview" && (
        <div className="flex flex-col gap-4 land:gap-3">
          {/* Team play styles — the identity picker. Selecting one rewires
              mentality + all instructions coherently; formation stays. */}
          <div>
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wide text-ink-500">Team Play Style</p>
              <p className="text-xs text-ink-400">
                {isCustomStyle
                  ? <>Custom — based on <span className="font-semibold text-ink-100">{style.label}</span> ({Math.round(coherence * 100)}% of the preset; identity bonus fades as you tweak)</>
                  : <>Playing <span className="font-semibold text-ink-100">{style.label}</span> — full identity bonus</>}
              </p>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1 land:gap-2.5" data-testid="style-picker">
              {STYLE_ORDER.map((id) => {
                const s = TACTICAL_STYLES[id];
                const active = tactic.tacticalStyleId === id;
                return (
                  <button
                    key={id}
                    onClick={() => handleApplyStyle(id)}
                    className={`tl-press-card flex min-h-[104px] w-[208px] shrink-0 flex-col rounded-card border p-3 text-left land:min-h-[96px] land:w-[196px] ${active ? "tl-pop" : ""} ${
                      active
                        ? isCustomStyle
                          ? "border-dashed border-accent-400 bg-accent-500/15"
                          : "border-accent-400 bg-accent-500/20 shadow-glow"
                        : "border-navy-600 bg-navy-900 hover:bg-navy-800"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-display text-[15px] leading-tight text-ink-100">{s.label}</span>
                      {active && (
                        <span className="tl-pop shrink-0 rounded bg-accent-500 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                          {isCustomStyle ? "Custom" : "Active"}
                        </span>
                      )}
                    </span>
                    <span className="mt-1 line-clamp-2 text-[11px] leading-snug text-ink-400">{s.description}</span>
                    <span className="mt-auto pt-1.5 text-[10px] leading-snug text-ink-500">{s.bullets[0]}</span>
                  </button>
                );
              })}
            </div>
          </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 land:grid-cols-3 land:gap-3">
          <div className="flex flex-col gap-4 land:gap-3">

            <div className="rounded-card border border-navy-600 bg-navy-900 p-4">
              <p className="mb-2 text-[11px] uppercase tracking-wide text-ink-500">Mentality</p>
              <div className="flex flex-wrap gap-1.5">
                {MENTALITIES.map((m) => (
                  <button
                    key={m}
                    onClick={() => updateTactic({ mentality: m })}
                    className={`tl-press min-h-[40px] rounded-card px-3 py-2 text-xs capitalize ${tactic.mentality === m ? "tl-pop bg-accent-500 font-semibold text-white" : "bg-navy-800 text-ink-300"}`}
                  >
                    {m.replace(/-/g, " ")}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-card border border-navy-600 bg-navy-900 p-4">
              <p className="text-[11px] uppercase tracking-wide text-ink-500">Formation</p>
              <p className="mt-1 font-display text-2xl text-ink-100">
                {tactic.inPossession.formation}
                <span className="ml-2 align-middle text-sm text-ink-500">→ {tactic.outOfPossession.formation} out of possession</span>
              </p>
              <div className="mt-3 flex gap-6">
                <MiniBar label="Familiarity" value={tactic.familiarity} />
                <MiniBar label="Intensity" value={intensity} tone="danger" />
              </div>
              <p className="mt-2 text-xs text-ink-500">
                Fluidity: {fluidityLabel(tactic)}
                {(inCustom || outCustom) && (
                  <span className="ml-2 rounded bg-accent-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent-400">
                    Custom shape{inCustom && outCustom ? " (both phases)" : inCustom ? " (in possession)" : " (out of possession)"}
                  </span>
                )}
              </p>
              <button onClick={() => setTopTab("Formation")} className="mt-3 min-h-[44px] w-full rounded-card bg-gradient-to-r from-accent-500 to-accent-600 px-4 py-2.5 text-sm font-semibold text-white shadow-glow tl-press">
                Open Formation
              </button>
            </div>
          </div>

          <div className="glass-panel h-fit rounded-card p-4">
            <div className="mb-3 flex items-baseline justify-between">
              <p className="text-[11px] uppercase tracking-wide text-ink-500">Tactical Effectiveness</p>
              <p className="font-data text-3xl font-bold leading-none text-positive-500">{effectiveness.overall}</p>
            </div>
            <Pillar label="Player ability" value={effectiveness.ability} hint="Role suitability of the XI" />
            <Pillar label="Next-match info" value={effectiveness.nextMatchInfo} hint="Data analysis + scouting" />
            <Pillar label="Buy-in" value={effectiveness.buyIn} hint="Morale + personality" />
            <Pillar label="Understanding" value={effectiveness.understanding} hint={`Familiarity, discounted by complexity ${effectiveness.complexity}/100`} />
            <p className="mt-2 text-xs leading-snug text-ink-500">
              Complexity {effectiveness.complexity}/100 — more extreme instructions take longer to bed in.
              Engine effect now: {describeModifiers(modifiers)}.
            </p>
          </div>

          <div className="flex flex-col gap-4 land:gap-3">
            <BulletCard title="In Possession" bullets={describeInPossession(tactic)} />
            <BulletCard title="In Transition" bullets={describeTransition(tactic)} />
            <BulletCard title="Out Of Possession" bullets={describeOutOfPossession(tactic)} />
            <button onClick={() => setTopTab("Instructions")} className="min-h-[44px] rounded-card border border-navy-600 bg-navy-900 px-4 py-2.5 text-sm font-semibold text-ink-100 hover:bg-navy-800 tl-press">
              Edit Instructions
            </button>
          </div>
        </div>
        </div>
      )}

      {topTab === "Formation" && (
        <div className="grid grid-cols-1 gap-3 land:grid-cols-[minmax(0,1fr)_268px] xl:grid-cols-[minmax(0,1fr)_330px]">
          {/* Portrait-only header (landscape controls live in the right rail) */}
          <div className="flex items-center gap-2 land:hidden">
            <button onClick={() => setChangingFormation(true)} className="min-h-[44px] flex-1 rounded-card bg-gradient-to-r from-accent-500 to-accent-600 px-4 py-2 text-left text-white shadow-glow tl-press">
              <span className="block text-[10px] uppercase tracking-wide opacity-80">Formation — tap to change</span>
              <span className="font-display text-lg leading-tight">{pitchPhase === "in" ? tactic.inPossession.formation : tactic.outOfPossession.formation}</span>
            </button>
            <div className="flex overflow-hidden rounded-card border border-navy-600">
              {(["in", "out"] as const).map((p) => (
                <button key={p} onClick={() => setPitchPhase(p)} className={`min-h-[44px] px-3 py-2 text-xs font-semibold ${pitchPhase === p ? "bg-accent-500 text-white" : "bg-navy-800 text-ink-300"}`}>
                  {p === "in" ? "In poss." : "Out of poss."}
                </button>
              ))}
            </div>
          </div>

          {/* The pitch — the star of this tab */}
          <div className="relative">
            <div className="h-[64dvh] land:h-[calc(100dvh-118px)] xl:h-[calc(100dvh-190px)]">
              {pitchPhase === "in" ? (
                <FormationPitch
                  fill draggable
                  coords={inCoords} slotPositions={inSlots} assignments={inAssignments}
                  players={world.players} onSlotClick={(i) => setSelectedSlot(i)} selectedSlot={selectedSlot}
                  roleLabels={roleLabels} suitability={suitability}
                  onPositionChange={(i, c) => handlePositionChange("in", i, c)}
                />
              ) : (
                <FormationPitch
                  fill draggable
                  coords={outCoords} slotPositions={outSlots} assignments={outAssignments}
                  players={world.players} onSlotClick={() => {}} selectedSlot={null}
                  suitability={outSuitability}
                  onPositionChange={(i, c) => handlePositionChange("out", i, c)}
                />
              )}
            </div>
            {pitchCustom && (
              <span className="absolute left-2 top-2 z-40 rounded-card bg-accent-500/90 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-white shadow-glow">
                Custom shape
              </span>
            )}
            {pitchCustom && (
              <button
                onClick={() => handleResetPositions(pitchPhase)}
                className="absolute right-2 top-2 z-40 min-h-[36px] rounded-card bg-navy-950/85 px-3 py-1.5 text-xs font-semibold text-ink-100 ring-1 ring-navy-600 tl-press"
              >
                Reset positions
              </button>
            )}
            <span className="pointer-events-none absolute bottom-2 left-2 z-40 hidden rounded-card bg-navy-950/75 px-2.5 py-1 text-[11px] text-ink-300 land:inline">
              Drag players to customise the shape · tap to edit role
            </span>
            <span className="mt-2 inline-flex items-center gap-1.5 rounded-card bg-navy-900 px-2.5 py-1.5 text-xs text-ink-200 land:hidden">
              <span className="h-2 w-2 rounded-full bg-accent-400" />
              {pitchPhase === "in" ? "In possession" : "Out of possession"} · Fluidity: {fluidityLabel(tactic)} · drag players to move them
              <span className="hidden text-ink-500 sm:inline">· ring = role suitability · tap a player to edit</span>
            </span>
          </div>

          {/* Right rail: controls, XI, editor, bench */}
          <div className="flex flex-col gap-3 land:max-h-[calc(100dvh-118px)] land:overflow-y-auto land:pr-1 xl:max-h-[calc(100dvh-190px)]">
            <div className="hidden flex-col gap-2 land:flex">
              <button onClick={() => setChangingFormation(true)} className="min-h-[44px] rounded-card bg-gradient-to-r from-accent-500 to-accent-600 px-4 py-2 text-left text-white shadow-glow tl-press">
                <span className="block text-[10px] uppercase tracking-wide opacity-80">Formation — tap to change</span>
                <span className="font-display text-xl leading-tight">{tactic.inPossession.formation}</span>
              </button>
              <div className="flex overflow-hidden rounded-card border border-navy-600">
                {(["in", "out"] as const).map((p) => (
                  <button key={p} onClick={() => setPitchPhase(p)} className={`min-h-[40px] flex-1 px-2 py-2 text-xs font-semibold ${pitchPhase === p ? "bg-accent-500 text-white" : "bg-navy-800 text-ink-300"}`}>
                    {p === "in" ? "In possession" : "Out of possession"}
                  </button>
                ))}
              </div>
              {pitchPhase === "out" && (
                <div className="rounded-card border border-navy-600 bg-navy-900 p-3">
                  <LeveledSlider label="Out-of-Possession Shape" value={tactic.outOfPossession.formation}
                    levels={FORMATIONS as unknown as readonly string[]}
                    onChange={(v) => handleOutOfPossessionFormationChange(v)} />
                </div>
              )}
              <div className="flex gap-5 rounded-card border border-navy-600 bg-navy-900 px-3 py-2">
                <MiniBar label="Familiarity" value={tactic.familiarity} />
                <MiniBar label="Intensity" value={intensity} tone="danger" />
              </div>
            </div>

            {selectedSlot !== null && pitchPhase === "in" && (
              <div className="rounded-card border border-accent-500/40 bg-navy-900 p-3">
                <PlayerPicker
                  slotPosition={inSlots[selectedSlot]!} candidateIds={club.squadIds}
                  currentId={inAssignments[selectedSlot] ?? null} players={world.players}
                  onPick={(id) => handleAssign(selectedSlot, id)} onClose={() => setSelectedSlot(null)}
                />
                {selectedPlayerId && selectedRole && (
                  <>
                    <p className="mt-2 text-xs text-ink-300">
                      {world.players[selectedPlayerId]?.lastName} suitability:{" "}
                      <span className="font-data font-bold text-positive-500">{Math.round(suitability[selectedSlot] ?? 0)}/100</span>{" "}
                      ({suitabilityLabel(suitability[selectedSlot] ?? 0).label}) — duty and role feed the match engine directly.
                    </p>
                    <RoleDutyPicker
                      slot={inSlots[selectedSlot]!} roleCode={selectedRole.roleCode} duty={selectedRole.duty}
                      onRoleChange={(r) => handleRoleChange(selectedPlayerId, r)}
                      onDutyChange={(d) => handleDutyChange(selectedPlayerId, d)}
                    />
                  </>
                )}
              </div>
            )}

            <div className="rounded-card border border-navy-600 bg-navy-900 p-3">
              <p className="mb-2 text-[11px] uppercase tracking-wide text-ink-500">Starting XI — tap to edit</p>
              <div className="flex flex-col">
                {inAssignments.map((id, i) => {
                  const p = id ? world.players[id] : undefined;
                  const s = suitability[i];
                  return (
                    <button key={i} onClick={() => { setPitchPhase("in"); setSelectedSlot(i); }}
                      className={`flex min-h-[40px] items-center gap-2 rounded-card px-2 py-1.5 text-left text-sm ${selectedSlot === i ? "bg-accent-500/20" : "hover:bg-navy-800"}`}>
                      <span className="w-10 shrink-0 font-data text-[11px] font-bold text-ink-500">{inSlots[i]}</span>
                      <span className="min-w-0 flex-1 truncate text-ink-100">{p ? p.lastName : "— empty —"}</span>
                      {roleLabels[i] && <span className="shrink-0 rounded bg-accent-500/20 px-1.5 py-0.5 text-[10px] font-bold text-accent-400">{roleLabels[i]}</span>}
                      {p && <span className="shrink-0 font-data text-xs text-ink-300">{caToOverall(p.currentAbility)}</span>}
                      {s !== undefined && (
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" title={`Suitability ${Math.round(s)}/100`}
                          style={{ background: s >= 70 ? "#2FE38A" : s >= 55 ? "#F5C445" : "#FF5A6E" }} />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-card border border-navy-600 bg-navy-900 p-3">
              <p className="mb-2 text-[11px] uppercase tracking-wide text-ink-500">Substitutes ({bench.length})</p>
              <div className="flex flex-wrap gap-2">
                {bench.map((id) => {
                  const p = world.players[id];
                  if (!p) return null;
                  return (
                    <div key={id} className="flex flex-col items-center gap-0.5 rounded-card bg-navy-800 px-2.5 py-1.5 text-center">
                      <span className="font-data text-xs font-bold text-ink-100">{p.positions[0]}</span>
                      <span className="max-w-[72px] truncate text-[11px] text-ink-300">{p.lastName}</span>
                      <span className="text-[10px] text-positive-500">{100 - p.fatigue}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {topTab === "Instructions" && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3 land:grid-cols-3 land:gap-3">
          <div className="rounded-card border border-positive-500/30 bg-navy-900 p-4">
            <p className="mb-3 rounded-card bg-positive-500/15 px-2 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-positive-500">
              In Possession
            </p>
            <div className="flex flex-col gap-4">
              <LeveledSlider label="Attacking Width" value={tactic.inPossession.instructions.width}
                levels={["narrow", "balanced", "wide"] as const}
                onChange={(v) => updateTactic({ inPossession: { ...tactic.inPossession, instructions: { ...tactic.inPossession.instructions, width: v } } })} />
              <LeveledSlider label="Approach Play" value={tactic.attack.finalThirdRunning}
                levels={["run-at-defence", "through-balls"] as const}
                labels={{ "run-at-defence": "Run at defence", "through-balls": "Pass into space" }}
                onChange={(v) => updateTactic({ attack: { ...tactic.attack, finalThirdRunning: v } })} />
              <PairToggle label="Crossing" value={tactic.attack.finalThirdCrossing}
                a="early-crosses" b="look-for-overlap" aLabel="Early Crosses" bLabel="Look For Overlap"
                onChange={(v) => updateTactic({ attack: { ...tactic.attack, finalThirdCrossing: v } })} />
              <PairToggle label="Shooting" value={tactic.attack.finalThirdShooting}
                a="work-into-box" b="shoot-on-sight" aLabel="Work Into Box" bLabel="Shoot On Sight"
                onChange={(v) => updateTactic({ attack: { ...tactic.attack, finalThirdShooting: v } })} />
              <LeveledSlider label="Passing Directness" value={tactic.inPossession.instructions.passingDirectness}
                levels={["short", "mixed", "direct", "long"] as const}
                onChange={(v) => updateTactic({ inPossession: { ...tactic.inPossession, instructions: { ...tactic.inPossession.instructions, passingDirectness: v } } })} />
              <LeveledSlider label="Tempo" value={tactic.inPossession.instructions.tempo}
                levels={["slow", "normal", "fast"] as const}
                onChange={(v) => updateTactic({ inPossession: { ...tactic.inPossession, instructions: { ...tactic.inPossession.instructions, tempo: v } } })} />
              <LeveledSlider label="Creative Freedom" value={tactic.inPossession.instructions.creativeFreedom}
                levels={["disciplined", "balanced", "expressive"] as const}
                onChange={(v) => updateTactic({ inPossession: { ...tactic.inPossession, instructions: { ...tactic.inPossession.instructions, creativeFreedom: v } } })} />
              <LeveledSlider label="Play Through" value={tactic.inPossession.instructions.playThroughBias}
                levels={["left", "balanced", "centre", "right"] as const}
                onChange={(v) => updateTactic({ inPossession: { ...tactic.inPossession, instructions: { ...tactic.inPossession.instructions, playThroughBias: v } } })} />
              <ToggleRow label="Play Out Of Defence" value={tactic.inPossession.instructions.buildUpFromBack}
                onChange={(v) => updateTactic({ inPossession: { ...tactic.inPossession, instructions: { ...tactic.inPossession.instructions, buildUpFromBack: v } } })} />
              <LeveledSlider label="Passing Focus" value={tactic.attack.passingFocus}
                levels={["left", "both-flanks", "mixed", "centre", "right"] as const}
                labels={{ "both-flanks": "Both flanks" }}
                onChange={(v) => updateTactic({ attack: { ...tactic.attack, passingFocus: v } })} />
            </div>
          </div>

          <div className="rounded-card border border-warning-500/30 bg-navy-900 p-4">
            <p className="mb-3 rounded-card bg-warning-500/15 px-2 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-warning-500">
              In Transition
            </p>
            <div className="flex flex-col gap-4">
              <LeveledSlider label="Counter-Press" value={tactic.transition.counterPressIntensity}
                levels={["cautious", "normal", "committed"] as const}
                labels={{ cautious: "Rarely", normal: "Sometimes", committed: "Much More Often" }}
                onChange={(v) => updateTactic({ transition: { ...tactic.transition, counterPressIntensity: v } })} />
              <LeveledSlider label="Counter Attack" value={tactic.transition.counterAttackSpeed}
                levels={["hold-shape", "counter", "fast-break"] as const}
                labels={{ "hold-shape": "Hold shape", "fast-break": "Fast break" }}
                onChange={(v) => updateTactic({ transition: { ...tactic.transition, counterAttackSpeed: v } })} />
              <LeveledSlider label="Transition Passing" value={tactic.transition.transitionDirectness}
                levels={["short", "mixed", "direct", "long"] as const}
                onChange={(v) => updateTactic({ transition: { ...tactic.transition, transitionDirectness: v } })} />
              <LeveledSlider label="GK Distribution" value={tactic.attack.goalkeeperDistribution}
                levels={["short", "mixed", "long"] as const}
                onChange={(v) => updateTactic({ attack: { ...tactic.attack, goalkeeperDistribution: v } })} />
              <p className="text-xs leading-snug text-ink-500">
                The seconds after possession changes hands: counter-press to win it straight back, or drop into shape.
                GK distribution and transition passing decide how quickly you break.
              </p>
            </div>
          </div>

          <div className="rounded-card border border-accent-500/30 bg-navy-900 p-4">
            <p className="mb-3 rounded-card bg-accent-500/15 px-2 py-1.5 text-center text-xs font-bold uppercase tracking-wide text-accent-400">
              Out Of Possession
            </p>
            <div className="flex flex-col gap-4">
              <LeveledSlider label="Defensive Line" value={tactic.outOfPossession.instructions.defensiveLine}
                levels={["deep", "balanced", "high"] as const}
                onChange={(v) => updateTactic({ outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, defensiveLine: v } } })} />
              <LeveledSlider label="Defensive Width" value={tactic.outOfPossession.instructions.defensiveWidth}
                levels={["narrow", "balanced", "wide"] as const}
                onChange={(v) => updateTactic({ outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, defensiveWidth: v } } })} />
              <LeveledSlider label="Pressing" value={tactic.outOfPossession.instructions.closingDown}
                levels={["sit-back", "own-half", "all-over"] as const}
                labels={{ "sit-back": "Rarely", "own-half": "Sometimes", "all-over": "Much More Often" }}
                onChange={(v) => updateTactic({ outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, closingDown: v } } })} />
              <LeveledSlider label="Tackling" value={tactic.outOfPossession.instructions.tackling}
                levels={["cautious", "normal", "committed"] as const}
                labels={{ cautious: "Stay on feet", normal: "Normal", committed: "Get stuck in" }}
                onChange={(v) => updateTactic({ outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, tackling: v } } })} />
              <PairToggle label="Marking" value={tactic.outOfPossession.instructions.marking}
                a="zonal" b="man" aLabel="Zonal" bLabel="Man marking"
                onChange={(v) => updateTactic({ outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, marking: v } } })} />
              <ToggleRow label="Offside Trap" value={tactic.outOfPossession.instructions.offsideTrap}
                onChange={(v) => updateTactic({ outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, offsideTrap: v } } })} />
              <ToggleRow label="Time Wasting" value={tactic.outOfPossession.instructions.timeWasting}
                onChange={(v) => updateTactic({ outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, timeWasting: v } } })} />
              <LeveledSlider label="Out-of-Possession Shape" value={tactic.outOfPossession.formation}
                levels={FORMATIONS as unknown as readonly string[]}
                onChange={(v) => handleOutOfPossessionFormationChange(v)} />
              <p className="text-xs leading-snug text-ink-500">Every instruction here changes the match engine — pressing/tempo raise fatigue and fouls, a high line suppresses chances but concedes better ones, shoot-on-sight trades quality for volume.</p>
            </div>
          </div>
        </div>
      )}

      {topTab === "Player" && (
        <Card>
          <CardHeader title="Player Instructions" subtitle="Tap a slot on the pitch to change that player's role and duty" />
          <div className="tl-pitch-wrap mx-auto max-w-sm land:max-w-none">
            <FormationPitch
              coords={inCoords} slotPositions={inSlots} assignments={inAssignments}
              players={world.players} onSlotClick={(i) => setSelectedSlot(i)} selectedSlot={selectedSlot}
              roleLabels={roleLabels}
            />
          </div>
          {selectedSlot !== null && selectedPlayerId && selectedRole && (
            <RoleDutyPicker
              slot={inSlots[selectedSlot]!} roleCode={selectedRole.roleCode} duty={selectedRole.duty}
              onRoleChange={(r) => handleRoleChange(selectedPlayerId, r)}
              onDutyChange={(d) => handleDutyChange(selectedPlayerId, d)}
            />
          )}
        </Card>
      )}

      {topTab === "Set Pieces" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SetPieceCard
            title="Corners" routine={tactic.setPieces.cornersAttacking} startingXI={startingXI} players={world.players}
            routineOptions={["near-post", "far-post", "short-corner"]}
            onChange={(patch) => updateSetPieces({ cornersAttacking: { ...tactic.setPieces.cornersAttacking, ...patch } })}
          />
          <SetPieceCard
            title="Free kicks" routine={tactic.setPieces.freeKicksAttacking} startingXI={startingXI} players={world.players}
            routineOptions={["direct-shot", "edge-of-box", "far-post"]}
            onChange={(patch) => updateSetPieces({ freeKicksAttacking: { ...tactic.setPieces.freeKicksAttacking, ...patch } })}
          />
          <Card>
            <CardHeader title="Defending corners" />
            <div className="flex gap-1.5">
              {(["zonal", "man-marking", "mixed"] as const).map((m) => (
                <button key={m} onClick={() => updateSetPieces({ cornersDefending: m })}
                  className={`rounded-card px-2.5 py-1.5 text-xs capitalize ${tactic.setPieces.cornersDefending === m ? "bg-accent-500 font-semibold text-white" : "bg-navy-800 text-ink-300"}`}>
                  {m.replace("-", " ")}
                </button>
              ))}
            </div>
          </Card>
        </div>
      )}

      {topTab === "Penalties" && (
        <Card>
          <CardHeader title="Penalty takers" subtitle="Ranked by composure and finishing" />
          <div className="flex flex-col gap-1">
            {startingXI
              .map((id) => world.players[id])
              .filter((p): p is Player => !!p)
              .sort((a, b) => (b.attributes.mental.composure + b.attributes.technical.finishing) - (a.attributes.mental.composure + a.attributes.technical.finishing))
              .map((p, i) => (
                <div key={p.id} className="flex items-center justify-between rounded-card bg-navy-800 px-3 py-2 text-sm">
                  <span className="text-ink-200">{i + 1}. {p.firstName} {p.lastName}</span>
                  <span className="font-data text-xs text-ink-500">Composure {p.attributes.mental.composure} · Finishing {p.attributes.technical.finishing}</span>
                </div>
              ))}
          </div>
        </Card>
      )}

      {topTab === "Captains" && (
        <Card>
          <CardHeader title="Captain" subtitle="Pick your on-pitch leader" />
          <div className="flex flex-col gap-1">
            {[...club.squadIds]
              .map((id) => world.players[id])
              .filter((p): p is Player => !!p)
              .sort((a, b) => b.attributes.mental.leadership - a.attributes.mental.leadership)
              .map((p) => (
                <button key={p.id} onClick={() => setCaptain(p.id)}
                  className={`flex items-center justify-between rounded-card px-3 py-2 text-left text-sm ${club.captainId === p.id ? "bg-accent-500/20 text-accent-400" : "text-ink-200 hover:bg-navy-800"}`}>
                  <span>{p.firstName} {p.lastName} {club.captainId === p.id && <span className="ml-1 text-xs">(C)</span>}</span>
                  <span className="font-data text-xs text-ink-500">Leadership {p.attributes.mental.leadership}</span>
                </button>
              ))}
          </div>
        </Card>
      )}

      {topTab === "Match Plans" && (
        <Card>
          <CardHeader title="Match Plans" />
          <p className="text-sm text-ink-500">
            Conditional plans (e.g. auto-switching mentality when winning/drawing/losing) aren&apos;t simulated yet —
            for now, use the live mentality change from the Matchday tactics panel during a match.
          </p>
        </Card>
      )}

      </div>
      {creatingTactic && (
        <CreateTacticModal currentFormation={tactic.inPossession.formation} onConfirm={handleCreateTactic} onClose={() => setCreatingTactic(false)} />
      )}
      {changingFormation && (
        <FormationPopover currentFormation={tactic.inPossession.formation} onPick={handleInPossessionFormationChange} onClose={() => setChangingFormation(false)} />
      )}
    </div>
  );
}

// ---- Small display helpers -----------------------------------------------------

function Pillar({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="mb-2">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-medium text-ink-200">{label}</span>
        <span className="font-data text-sm font-bold text-ink-100">{value}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-navy-700">
        <div className={`tl-bar h-full rounded-full ${value >= 70 ? "bg-positive-500" : value >= 50 ? "bg-warning-500" : "bg-danger-500"}`} style={{ width: `${value}%` }} />
      </div>
      <p className="text-[10px] text-ink-500">{hint}</p>
    </div>
  );
}

function BulletCard({ title, bullets }: { title: string; bullets: string[] }) {
  return (
    <div className="rounded-card border border-navy-600 bg-navy-900 p-3">
      <p className="mb-1.5 text-[11px] uppercase tracking-wide text-ink-500">{title}</p>
      <ul className="flex flex-col gap-1">
        {bullets.map((b) => <li key={b} className="text-sm text-ink-200">{b}</li>)}
      </ul>
    </div>
  );
}

function MiniBar({ label, value, tone = "positive" }: { label: string; value: number; tone?: "positive" | "danger" }) {
  return (
    <div className="w-20">
      <p className="text-[10px] text-ink-500">{label}</p>
      <div className="h-1.5 overflow-hidden rounded-full bg-navy-700">
        <div className={`tl-bar h-full rounded-full ${tone === "positive" ? "bg-positive-500" : "bg-accent-500"}`} style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function PairToggle<T extends string>({
  label, value, a, b, aLabel, bLabel, onChange,
}: { label: string; value: T; a: T; b: T; aLabel: string; bLabel: string; onChange: (v: T) => void }) {
  return (
    <div>
      <p className="mb-1 text-xs uppercase tracking-wide text-ink-500">{label}</p>
      <div className="flex overflow-hidden rounded-card border border-navy-600">
        <button onClick={() => onChange(a)} className={`tl-press min-h-[40px] flex-1 px-2 py-2 text-xs ${value === a ? "bg-accent-500 font-semibold text-white" : "bg-navy-800 text-ink-300"}`}>{aLabel}</button>
        <button onClick={() => onChange(b)} className={`tl-press min-h-[40px] flex-1 px-2 py-2 text-xs ${value === b ? "bg-accent-500 font-semibold text-white" : "bg-navy-800 text-ink-300"}`}>{bLabel}</button>
      </div>
    </div>
  );
}

function ToggleRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-xs uppercase tracking-wide text-ink-500">{label}</span>
      <div className="flex gap-1.5">
        {[false, true].map((v) => (
          <button key={String(v)} onClick={() => onChange(v)}
            className={`min-h-[40px] rounded-card px-3 py-2 text-xs ${value === v ? "bg-accent-500 font-semibold text-white" : "bg-navy-800 text-ink-300"}`}>
            {v ? "Yes" : "No"}
          </button>
        ))}
      </div>
    </div>
  );
}

function RoleDutyPicker({
  slot, roleCode, duty, onRoleChange, onDutyChange,
}: { slot: PositionCode; roleCode: RoleCode; duty: RoleDuty; onRoleChange: (r: RoleCode) => void; onDutyChange: (d: RoleDuty) => void }) {
  const options: RoleDefinition[] = rolesForSlot(slot);
  const currentDuties = ROLE_CATALOG[roleCode].duties;
  return (
    <div className="mt-3 rounded-card border border-navy-600 bg-navy-800 p-3">
      <p className="mb-1.5 text-xs text-ink-500">Role</p>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {options.map((r) => (
          <button key={r.code} onClick={() => onRoleChange(r.code)} title={r.description}
            className={`rounded-card px-2.5 py-1.5 text-xs ${roleCode === r.code ? "bg-accent-500 font-semibold text-white" : "bg-navy-700 text-ink-300"}`}>
            {r.label}
          </button>
        ))}
      </div>
      <p className="mb-1.5 text-xs text-ink-500">Duty</p>
      <div className="flex flex-wrap gap-1.5">
        {currentDuties.map((d) => (
          <button key={d} onClick={() => onDutyChange(d)}
            className={`rounded-card px-2.5 py-1.5 text-xs capitalize ${duty === d ? "bg-pulse-500 font-semibold text-navy-950" : "bg-navy-700 text-ink-300"}`}>
            {d}
          </button>
        ))}
      </div>
    </div>
  );
}

function PlayerPicker({
  slotPosition, candidateIds, currentId, players, onPick, onClose,
}: { slotPosition: PositionCode; candidateIds: ID[]; currentId: ID | null; players: Record<ID, Player>; onPick: (id: ID) => void; onClose: () => void }) {
  const openPlayerProfile = useGameStore((s) => s.openPlayerProfile);
  const list = candidateIds
    .map((id) => players[id])
    .filter((p): p is NonNullable<typeof p> => !!p)
    .sort((a, b) => {
      const aFit = a.positions.includes(slotPosition) ? 1 : 0;
      const bFit = b.positions.includes(slotPosition) ? 1 : 0;
      return bFit - aFit || b.currentAbility - a.currentAbility;
    });

  return (
    <div className="mt-3 rounded-card border border-navy-600 bg-navy-800 p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-medium text-ink-100">Select {slotPosition}</p>
        <button onClick={onClose} className="text-xs text-ink-500">Close</button>
      </div>
      <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
        {list.map((p) => (
          <div key={p.id} className={`flex items-center justify-between rounded-card px-2 py-1.5 text-sm ${p.id === currentId ? "bg-accent-500/20 text-accent-400" : "text-ink-200 hover:bg-navy-700"}`}>
            <button onClick={() => onPick(p.id)} className="flex flex-1 items-center justify-between text-left">
              <span className="truncate">
                {p.firstName} {p.lastName}
                {!p.positions.includes(slotPosition) && <span className="ml-1 text-xs text-warning-500">(out of position)</span>}
              </span>
              <span className="ml-2 font-data text-ink-500">{caToOverall(p.currentAbility)}</span>
            </button>
            <button onClick={() => openPlayerProfile(p.id)} className="ml-2 shrink-0 rounded-full p-1 text-ink-500 hover:text-accent-400" title="View full attributes">
              <Info size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function SetPieceCard({
  title, routine, startingXI, players, routineOptions, onChange,
}: { title: string; routine: SetPieceRoutine; startingXI: ID[]; players: Record<ID, Player>; routineOptions: SetPieceRoutine["routine"][]; onChange: (patch: Partial<SetPieceRoutine>) => void }) {
  const xi = startingXI.map((id) => players[id]).filter((p): p is Player => !!p);
  const targets = new Set(routine.targetPlayerIds);

  function toggleTarget(id: ID) {
    const next = new Set(targets);
    if (next.has(id)) next.delete(id); else if (next.size < 3) next.add(id);
    onChange({ targetPlayerIds: [...next] });
  }

  return (
    <Card>
      <CardHeader title={title} />
      <div className="flex flex-col gap-3">
        <div>
          <p className="mb-1 text-xs text-ink-500">Taker</p>
          <select value={routine.designatedTakerId ?? ""} onChange={(e) => onChange({ designatedTakerId: e.target.value || null })}
            className="w-full rounded-card border border-navy-600 bg-navy-800 px-2 py-1.5 text-sm text-ink-100">
            <option value="">— none —</option>
            {xi.map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}
          </select>
        </div>
        <div>
          <p className="mb-1 text-xs text-ink-500">Routine</p>
          <div className="flex flex-wrap gap-1.5">
            {routineOptions.map((r) => (
              <button key={r} onClick={() => onChange({ routine: r })}
                className={`rounded-card px-2.5 py-1 text-xs capitalize ${routine.routine === r ? "bg-accent-500 font-semibold text-white" : "bg-navy-800 text-ink-300"}`}>
                {r.replace(/-/g, " ")}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs text-ink-500">Aerial targets (up to 3)</p>
          <div className="flex flex-wrap gap-1.5">
            {xi.map((p) => (
              <button key={p.id} onClick={() => toggleTarget(p.id)}
                className={`rounded-card px-2 py-1 text-xs ${targets.has(p.id) ? "bg-accent-500/20 text-accent-400" : "bg-navy-800 text-ink-300"}`}>
                {p.lastName}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}

function FormationPopover({ currentFormation, onPick, onClose }: { currentFormation: string; onPick: (f: string) => void; onClose: () => void }) {
  const [category, setCategory] = useState<"3-at-back" | "4-at-back" | "5-at-back">(FORMATION_CATEGORY[currentFormation] ?? "4-at-back");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="max-h-[94dvh] w-full max-w-sm overflow-y-auto rounded-card bg-navy-900 p-4 land:max-w-lg land:p-3" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <p className="font-display text-lg text-ink-100">Change formation</p>
          <button onClick={onClose}><X size={18} className="text-ink-500" /></button>
        </div>
        <div className="mb-2 flex gap-1 rounded-card border border-navy-600 bg-navy-800 p-1">
          {(["3-at-back", "4-at-back", "5-at-back"] as const).map((c) => (
            <button key={c} onClick={() => setCategory(c)} className={`flex-1 rounded-card px-2 py-1.5 text-xs capitalize ${category === c ? "bg-accent-500 font-semibold text-white" : "text-ink-400"}`}>
              {c.replace("-at-back", " at back")}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-1 land:grid land:grid-cols-3">
          {FORMATIONS.filter((f) => FORMATION_CATEGORY[f] === category).map((f) => (
            <button key={f} onClick={() => onPick(f)} className={`rounded-card px-3 py-2 text-left text-sm land:py-1.5 land:text-center ${f === currentFormation ? "bg-accent-500/20 text-accent-400" : "text-ink-200 hover:bg-navy-800"}`}>
              {f}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function CreateTacticModal({
  currentFormation, onConfirm, onClose,
}: { currentFormation: string; onConfirm: (styleId: TacticSetup["tacticalStyleId"], formation: string) => void; onClose: () => void }) {
  const [category, setCategory] = useState<"3-at-back" | "4-at-back" | "5-at-back">(FORMATION_CATEGORY[currentFormation] ?? "4-at-back");
  const [formation, setFormation] = useState(currentFormation);
  const [styleId, setStyleId] = useState<TacticSetup["tacticalStyleId"]>("clean-slate");

  const formationsInCategory = FORMATIONS.filter((f) => FORMATION_CATEGORY[f] === category);
  const style = TACTICAL_STYLES[styleId];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center">
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col land:max-h-[94dvh] land:max-w-2xl overflow-hidden rounded-t-card bg-navy-900 sm:rounded-card">
        <div className="flex items-center justify-between border-b border-navy-700 px-4 py-3">
          <p className="font-display text-lg text-ink-100">Create Tactic</p>
          <button onClick={onClose} className="text-ink-500"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <p className="mb-1.5 text-xs font-medium text-ink-500">Formation</p>
          <div className="mb-2 flex gap-1 rounded-card border border-navy-600 bg-navy-800 p-1">
            {(["3-at-back", "4-at-back", "5-at-back"] as const).map((c) => (
              <button key={c} onClick={() => { setCategory(c); const first = FORMATIONS.find((f) => FORMATION_CATEGORY[f] === c); if (first) setFormation(first); }}
                className={`flex-1 rounded-card px-2 py-1.5 text-xs capitalize ${category === c ? "bg-accent-500 font-semibold text-white" : "text-ink-400"}`}>
                {c.replace("-at-back", " at the back")}
              </button>
            ))}
          </div>
          <div className="mb-4 flex flex-col gap-1 land:grid land:grid-cols-3">
            {formationsInCategory.map((f) => (
              <button key={f} onClick={() => setFormation(f)}
                className={`flex items-center justify-between rounded-card px-3 py-2 text-sm ${formation === f ? "bg-accent-500/20 text-accent-400" : "text-ink-200 hover:bg-navy-800"}`}>
                <span>{f}</span>
                {formation === f && <span className="text-xs">Selected</span>}
              </button>
            ))}
          </div>
          <p className="mb-1.5 text-xs font-medium text-ink-500">Tactical style</p>
          <div className="flex flex-col gap-1">
            {STYLE_ORDER.map((id) => {
              const s = TACTICAL_STYLES[id];
              return (
                <button key={id} onClick={() => setStyleId(id)}
                  className={`rounded-card px-3 py-2 text-left text-sm ${styleId === id ? "bg-accent-500/20 text-accent-400" : "text-ink-200 hover:bg-navy-800"}`}>
                  <span className="flex items-center gap-1">
                    {s.label}
                    {s.proactiveness >= 2 && <Star size={11} className="text-warning-500" />}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 rounded-card border border-navy-700 p-2.5">
            <p className="text-xs text-ink-300">{style.description}</p>
            <ul className="mt-1.5 flex flex-col gap-1">
              {style.bullets.map((b) => <li key={b} className="flex gap-1.5 text-xs text-ink-500"><span className="text-accent-400">›</span>{b}</li>)}
            </ul>
          </div>
        </div>
        <div className="flex gap-2 border-t border-navy-700 p-4">
          <button onClick={onClose} className="flex-1 rounded-card border border-navy-600 py-2.5 text-sm text-ink-300">Cancel</button>
          <button onClick={() => onConfirm(styleId, formation)} className="flex-1 rounded-card bg-gradient-to-r from-accent-500 to-accent-600 py-2.5 text-sm font-semibold text-white">
            Confirm Tactic
          </button>
        </div>
      </div>
    </div>
  );
}
