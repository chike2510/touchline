"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useGameStore } from "@/state/gameStore";
import { Card, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { ClubCrest } from "@/components/ui/ClubCrest";
import { Play, Pause, Users, ClipboardList, BarChart3, X, RotateCcw } from "lucide-react";
import { PitchViz } from "@/components/matchday/PitchViz";
import { MatchTopBar } from "@/components/matchday/MatchTopBar";
import { MatchAnalyticsPanel } from "@/components/matchday/MatchAnalyticsPanel";
import { PostMatchSequence } from "@/components/matchday/PostMatchSequence";
import { EventFeed } from "@/components/matchday/EventFeed";
import { buildCommentaryFeed } from "@/engines/match/commentary";
import { DragSubBoard } from "@/components/matchday/DragSubBoard";
import { useLiveMatch } from "@/hooks/useGameLoop";
import { buildClubTacticForMatch, pickAutoLineup, autoAssignSetPieceTakers, reshapeTactic } from "@/engines/tactics/aiTactics";
import { buildMatchResultFromState, applyMatchStateToPlayers } from "@/engines/match/matchResult";
import { applyMatchResultToFanSentiment } from "@/engines/fanSentiment/fanSentimentEngine";
import { generatePostMatchStory } from "@/engines/media/mediaEngine";
import { bumpRivalry } from "@/engines/world/worldEngine";
import { progressCompetitions } from "@/engines/world/competitions";
import type { MatchContext, TeamMatchSetup } from "@/engines/match/matchTypes";
import type { Fixture, MatchResult, MediaStory, PositionCode, TacticSetup } from "@/domain/types";
import { computeTacticalEffectiveness, TEAM_TALKS, SHOUTS, teamTalkDelta, type TeamTalkId, type ShoutId } from "@/engines/tactics/effectiveness";

// Strictly the fixture the calendar linked to *today* — set once, at the
// moment ensureCalendarDay first created this date's entry. Using this
// (rather than scanning for "any unresolved fixture") is what stops a stale
// unplayed match from ever being treated as live again on a later date.
function findTodayFixture(world: NonNullable<ReturnType<typeof useGameStore.getState>["world"]>): Fixture | null {
  const today = world.calendar[world.currentDate];
  if (!today?.fixtureId) return null;
  return world.fixtures[today.fixtureId] ?? null;
}

// Fallback for the build-up screen on a non-matchday: just show whichever
// fixture is coming up next, purely for preview — never used to drive the
// live match view.
function findNextUpcomingFixture(world: NonNullable<ReturnType<typeof useGameStore.getState>["world"]>): Fixture | null {
  const candidates = Object.values(world.fixtures)
    .filter((f) => f.homeClubId === world.userClubId || f.awayClubId === world.userClubId)
    .filter((f) => f.status === "scheduled")
    .sort((a, b) => (a.kickoff < b.kickoff ? -1 : 1));
  return candidates[0] ?? null;
}

// A tactic can end up with fewer than 11 assigned starters right after a
// squad change (injury, sale, etc.) — this tops it back up to a full XI
// using the same auto-lineup logic AI clubs get, rebuilding both phase
// shapes and role assignments, rather than kicking off a match short-handed.
function autoFillUserLineupIfNeeded(
  world: NonNullable<ReturnType<typeof useGameStore.getState>["world"]>
): TacticSetup {
  const tactic = world.activeTactic;
  if (Object.keys(tactic.playerRoles).length >= 11) return tactic;
  const club = world.clubs[world.userClubId];
  if (!club) return tactic;
  const { startingXI } = pickAutoLineup(club.squadIds, world.players, tactic.inPossession.formation);
  const reshaped = reshapeTactic(tactic, tactic.inPossession.formation, startingXI);
  return autoAssignSetPieceTakers(reshaped, startingXI, world.players);
}

function hashSeed(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h >>> 0;
}

export default function MatchdayPage() {
  const world = useGameStore((s) => s.world);
  const mutateWorld = useGameStore((s) => s.mutateWorld);
  const advanceOnePhase = useGameStore((s) => s.advanceOnePhase);
  const [postMatch, setPostMatch] = useState<{ result: MatchResult; mediaStory: MediaStory | null } | null>(null);
  const [talkDone, setTalkDone] = useState(false);
  const [talkBoost, setTalkBoost] = useState(0);

  const todayFixture = world ? findTodayFixture(world) : null;
  const phase = world?.calendar[world.currentDate]?.phase;
  const isLive = phase === "matchday-live" && !!todayFixture;
  const fixture = todayFixture ?? (world ? findNextUpcomingFixture(world) : null);

  const matchSetups = useMemo(() => {
    if (!world || !fixture || !isLive) return null;
    const homeClub = world.clubs[fixture.homeClubId];
    const awayClub = world.clubs[fixture.awayClubId];
    if (!homeClub || !awayClub) return null;

    const userClubId = world.userClubId;
    const safeUserTactic = autoFillUserLineupIfNeeded(world);
    const homeTactic = homeClub.id === userClubId ? safeUserTactic : buildClubTacticForMatch(world, homeClub);
    const awayTactic = awayClub.id === userClubId ? safeUserTactic : buildClubTacticForMatch(world, awayClub);

    const home: TeamMatchSetup = {
      clubId: homeClub.id,
      preMatchMoraleBoost: homeClub.id === userClubId ? talkBoost : 0,
      tactic: homeTactic,
      startingXI: Object.keys(homeTactic.playerRoles),
      bench: homeClub.squadIds.filter((id) => !homeTactic.playerRoles[id]).slice(0, 9),
      substitutesUsed: 0,
      maxSubstitutions: 5,
    };
    const away: TeamMatchSetup = {
      clubId: awayClub.id,
      preMatchMoraleBoost: awayClub.id === userClubId ? talkBoost : 0,
      tactic: awayTactic,
      startingXI: Object.keys(awayTactic.playerRoles),
      bench: awayClub.squadIds.filter((id) => !awayTactic.playerRoles[id]).slice(0, 9),
      substitutesUsed: 0,
      maxSubstitutions: 5,
    };

    const referee = world.referees[fixture.refereeId];
    const context: MatchContext = {
      fixtureId: fixture.id,
      weather: fixture.weather,
      referee: referee ?? {
        id: "fallback", firstName: "Referee", lastName: "", nationality: "N/A",
        strictness: 50, advantagePlay: 50, homeBias: 0, consistency: 50,
      },
      isNeutralVenue: fixture.venueNeutral,
      homeAdvantageStrength: homeClub.stadium.atmosphere / 100,
    };

    return { home, away, context, seed: hashSeed(fixture.id) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, fixture, isLive, talkBoost]);

  const { state, playToMinute, substitute, changeTactic, shout } = useLiveMatch(talkDone ? matchSetups : null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(2);
  const [pausedForHalfTime, setPausedForHalfTime] = useState(false);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hasAutoPausedForHalfTimeRef = useRef(false);

  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (tickRef.current) clearInterval(tickRef.current);
    if (!isPlaying || !state || state.status === "finished") return;
    const msPerMinute = 900 / speed;
    tickRef.current = setInterval(() => {
      const current = stateRef.current;
      if (!current) return;
      playToMinute(Math.min(90, current.minute + 1));
    }, msPerMinute);
    return () => {
      if (tickRef.current) clearInterval(tickRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, speed, state?.status]);

  useEffect(() => {
    if (state && state.minute >= 45 && state.status !== "finished" && !hasAutoPausedForHalfTimeRef.current) {
      const isHalfTimeEvent = state.events.some((e) => e.type === "half-time");
      if (isHalfTimeEvent) {
        hasAutoPausedForHalfTimeRef.current = true;
        setIsPlaying(false);
        setPausedForHalfTime(true);
      }
    }
    if (state?.status === "finished") setIsPlaying(false);
  }, [state]);

  // GOAL overlay is bound to one specific goal event (scorer + score at
  // that moment) and pins the commentary ticker to that goal's line while
  // it shows — previously a free-floating 1.8s banner could overlap a
  // later "keeper equal to it" commentary line at 4x speed.
  const goalEvents = state?.events.filter((e) => e.type === "goal") ?? [];
  const lastGoalCountRef = useRef(0);
  const [goalMoment, setGoalMoment] = useState<{ minute: number; scorer: string; score: string } | null>(null);
  useEffect(() => {
    if (goalEvents.length > lastGoalCountRef.current) {
      lastGoalCountRef.current = goalEvents.length;
      const ev = goalEvents[goalEvents.length - 1]!;
      const scorer = ev.playerId ? world?.players[ev.playerId]?.lastName ?? "Goal" : "Goal";
      const hg = state?.events.filter((e) => e.type === "goal" && e.clubId === fixture?.homeClubId).length ?? 0;
      const ag = goalEvents.length - hg;
      setGoalMoment({ minute: ev.minute, scorer, score: `${hg}–${ag}` });
      const t = setTimeout(() => setGoalMoment(null), 2200);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goalEvents.length]);

  // Committed exactly once, the instant the match finishes — before the
  // post-match sequence is shown, so the Media Reactions / Recovery steps
  // have real generated content to display. `advanceOnePhase()` only fires
  // once the manager finishes clicking through the whole sequence. Hooks
  // can't be called conditionally, so this stays above every early return
  // below and guards its own preconditions internally instead.
  useEffect(() => {
    if (!world || !fixture || !state || state.status !== "finished" || postMatch) return;
    const homeClubRef = world.clubs[fixture.homeClubId];
    const attendance = Math.round((homeClubRef?.stadium.avgAttendance ?? 20000) * (0.85 + Math.random() * 0.15));
    const result = buildMatchResultFromState(state, fixture, attendance);
    let story: MediaStory | null = null;

    mutateWorld((w) => {
      const fx = w.fixtures[fixture.id];
      if (fx) { fx.status = "completed"; fx.result = result; }
      applyMatchStateToPlayers(w, state);
      applyMatchResultToFanSentiment(w, fixture, result);
      story = generatePostMatchStory(w, fixture, result);
      if (result.homeGoals !== result.awayGoals && Math.abs(result.homeGoals - result.awayGoals) >= 3) {
        bumpRivalry(w, fixture.homeClubId, fixture.awayClubId, 4, "Heavy defeat sparks bad blood");
      }
      // Cup tie? Settle a penalty shootout if level, make the next draw,
      // crown a winner — and reflect the shootout in the shown result.
      progressCompetitions(w);
      const settled = w.fixtures[fixture.id]?.result;
      if (settled?.decidedBy === "penalties") {
        result.winnerClubId = settled.winnerClubId;
        result.decidedBy = settled.decidedBy;
        result.penaltyScore = settled.penaltyScore;
      }
    });
    setPostMatch({ result, mediaStory: story });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, fixture, state?.status, postMatch]);

  // "Replay" — the engine simulates possession-tick outcomes rather than
  // tracking real player trajectories, so there's no frame buffer to scrub
  // back through. This re-plays the moment instead: it re-triggers the goal
  // flash/banner and re-surfaces the most recent notable event in the
  // commentary ticker, which is what "Replay" means in a stats-driven engine.
  const [replayPulse, setReplayPulse] = useState(0);
  function triggerReplay() {
    // Replay only re-shows the GOAL banner if the most recent notable
    // event actually was a goal — never over a save/miss.
    const lastGoal = [...(stateRef.current?.events ?? [])].reverse().find((e) => e.type === "goal");
    const lastNotable = [...(stateRef.current?.events ?? [])].reverse()
      .find((e) => ["goal", "chance-created", "chance-missed", "penalty-missed"].includes(e.type));
    if (lastGoal && lastNotable?.type === "goal") {
      const scorer = lastGoal.playerId ? world?.players[lastGoal.playerId]?.lastName ?? "Goal" : "Goal";
      setGoalMoment({ minute: lastGoal.minute, scorer, score: `${stateRef.current?.homeGoals ?? 0}–${stateRef.current?.awayGoals ?? 0}` });
      setTimeout(() => setGoalMoment(null), 1600);
    }
    setReplayPulse((p) => p + 1);
  }

  const [activePanel, setActivePanel] = useState<"subs" | "tactics" | "stats" | null>(null);

  if (!world) return <p className="px-4 py-6 text-sm text-ink-500">No save loaded.</p>;

  if (!fixture) {
    return (
      <div className="py-6">
        <p className="text-sm text-ink-500">No fixture scheduled right now. Advance the calendar from the top bar.</p>
      </div>
    );
  }

  const homeClub = world.clubs[fixture.homeClubId];
  const awayClub = world.clubs[fixture.awayClubId];
  const userIsHome = fixture.homeClubId === world.userClubId;
  const competitionName = (fixture.leagueId && world.leagues[fixture.leagueId]?.name)
    ?? (fixture.competitionId && world.competitions[fixture.competitionId]?.name)
    ?? "Friendly";

  // ---- Build-up screen (before kickoff) --------------------------------------
  if (!isLive) {
    return (
      <div className="flex flex-col gap-3 py-3 land:gap-2 land:py-1">
        <h1 className="font-display text-2xl text-ink-100">Matchday build-up</h1>
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <ClubCrest clubId={homeClub?.id} abbreviation={homeClub?.abbreviation} color={homeClub?.colors.primary} size={22} />
                {homeClub?.name ?? "TBC"} vs {awayClub?.name ?? "TBC"}
                <ClubCrest clubId={awayClub?.id} abbreviation={awayClub?.abbreviation} color={awayClub?.colors.primary} size={22} />
              </span>
            }
            subtitle={`${fixture.kickoff.slice(0, 10)} • ${fixture.weather}`}
            right={<Badge tone="amber">{userIsHome ? "Home" : "Away"}</Badge>}
          />
          <p className="text-sm text-ink-500">
            Set your tactic from the active tactic below, then tap Continue in the top bar to kick off.
            The lineup is auto-selected from your best-fit available players.
          </p>
        </Card>

        <BriefingCard world={world} fixture={fixture} />
        <Card>
          <CardHeader title="Your active tactic" subtitle={`${world.activeTactic.inPossession.formation} in possession → ${world.activeTactic.outOfPossession.formation} out of possession`} />
          <div className="flex flex-col gap-1.5 text-sm text-ink-300">
            <p>Mentality: <span className="capitalize text-ink-100">{world.activeTactic.mentality.replace(/-/g, " ")}</span></p>
           <p>
  Tempo:{" "}
  <span className="capitalize text-ink-100">
    {world.activeTactic.inPossession.instructions.tempo}
  </span>
  {" · "}
  Width:{" "}
  <span className="capitalize text-ink-100">
    {world.activeTactic.inPossession.instructions.width}
  </span>
</p>
            <p>Defensive line: <span className="capitalize text-ink-100">{world.activeTactic.outOfPossession.instructions.defensiveLine}</span> · Closing down: <span className="capitalize text-ink-100">{world.activeTactic.outOfPossession.instructions.closingDown.replace(/-/g, " ")}</span></p>
            <p>Familiarity: <span className="text-ink-100">{Math.round(world.activeTactic.familiarity)}/100</span></p>
          </div>
        </Card>
      </div>
    );
  }

  // ---- Live match --------------------------------------------------------------
  if (!talkDone) {
    return (
      <div className="flex flex-col gap-3 py-3 land:gap-2 land:py-1">
        <BriefingCard world={world} fixture={fixture} onTalk={(talk) => {
          if (talk) {
            const xi = Object.keys(world.activeTactic.playerRoles);
            const deltas = xi.map((id) => world.players[id]).filter(Boolean).map((p) => teamTalkDelta(talk, p!));
            setTalkBoost(deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0);
          }
          setTalkDone(true);
        }} />
      </div>
    );
  }
  if (!state) {
    return <p className="px-4 py-6 text-sm text-ink-500">Loading match engine…</p>;
  }

  const userSetup = state.home.clubId === world.userClubId ? state.home : state.away;
  const oppSetup = state.home.clubId === world.userClubId ? state.away : state.home;
  const finished = state.status === "finished";

  if (postMatch) {
    return (
      <PostMatchSequence
        state={state}
        result={postMatch.result}
        mediaStory={postMatch.mediaStory}
        players={world.players}
        homeClub={homeClub}
        awayClub={awayClub}
        userClubId={world.userClubId}
        onFinish={() => advanceOnePhase()}
      />
    );
  }

  const commentaryFeed = buildCommentaryFeed(state.events, world.players, {
    home: homeClub, away: awayClub, homeClubId: fixture.homeClubId,
  });
  const latestCommentary = goalMoment
    ? commentaryFeed.find((c) => c.type === "goal" && c.minute === goalMoment.minute) ?? commentaryFeed[0]
    : commentaryFeed[0];
  void replayPulse;

  const totalPoss = state.possessionHomeTicks + state.possessionAwayTicks;
  const possessionHome = totalPoss > 0 ? Math.round((state.possessionHomeTicks / totalPoss) * 100) : 50;

  return (
    <div className="fixed inset-0 z-30 flex flex-col gap-1.5 bg-navy-950 p-2 land:grid land:grid-cols-[minmax(0,1fr)_292px] land:grid-rows-[auto_minmax(0,1fr)_auto_auto]">
      {goalMoment && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center">
          <div className="animate-bounce rounded-card bg-gradient-to-r from-accent-500 to-pulse-500 px-8 py-4 text-center shadow-glow">
            <div className="text-2xl font-display font-bold text-navy-950">GOAL!</div>
            <div className="text-sm font-bold text-navy-950">{goalMoment.scorer} {goalMoment.minute}&apos; · {goalMoment.score}</div>
          </div>
        </div>
      )}

      <div className="land:col-span-2"><MatchTopBar
        competitionName={competitionName}
        homeName={homeClub?.shortName ?? "Home"}
        awayName={awayClub?.shortName ?? "Away"}
        homeCrestClubId={homeClub?.id}
        awayCrestClubId={awayClub?.id}
        homeColor={homeClub?.colors.primary}
        awayColor={awayClub?.colors.primary}
        homeGoals={state.homeGoals}
        awayGoals={state.awayGoals}
        minute={state.minute}
        status={state.status}
        stadiumName={homeClub?.stadium.name ?? "Stadium"}
        attendance={Math.round((homeClub?.stadium.avgAttendance ?? 20000) * 0.9)}
        weather={fixture.weather}
      /></div>

      <div className="min-h-0 flex-1 land:row-span-3">
        <PitchViz
          minute={state.minute}
          possessionHome={possessionHome}
          lastEvent={state.events[state.events.length - 1]}
          homeSetup={state.home}
          awaySetup={state.away}
          players={world.players}
          homeColor={homeClub?.colors.primary}
          awayColor={awayClub?.colors.primary}
          homeName={homeClub?.shortName}
          awayName={awayClub?.shortName}
        />
      </div>

      {latestCommentary && (
        <div className="glass-panel flex min-w-0 items-center gap-2 rounded-card px-3 py-2 text-sm land:self-start land:py-1.5 land:text-xs">
          <span className="font-data text-xs text-ink-500">{latestCommentary.minute}&apos;</span>
          <span className="truncate text-ink-200">{latestCommentary.text}</span>
        </div>
      )}

      {!finished && (
        <div className="flex min-w-0 items-center gap-2">
          {pausedForHalfTime ? (
            <button
              onClick={() => { setPausedForHalfTime(false); setIsPlaying(true); }}
              className="flex-1 rounded-card bg-gradient-to-r from-accent-500 to-accent-600 px-3 py-2.5 text-sm font-semibold text-navy-950 shadow-glow active:scale-95"
            >
              Kick off second half
            </button>
          ) : (
            <button
              onClick={() => setIsPlaying((p) => !p)}
              className={`flex flex-1 items-center justify-center gap-2 rounded-card px-3 py-2.5 text-sm font-semibold active:scale-95 ${
                isPlaying ? "bg-navy-700 text-ink-100" : "bg-gradient-to-r from-accent-500 to-accent-600 text-navy-950 shadow-glow"
              }`}
            >
              {isPlaying ? <><Pause size={16} aria-hidden /> Pause</> : <><Play size={16} aria-hidden /> Play</>}
            </button>
          )}
          <button
            onClick={triggerReplay}
            className="flex items-center gap-1 rounded-card border border-navy-600 bg-navy-800 px-2.5 py-2.5 text-xs text-ink-300"
            aria-label="Replay"
          >
            <RotateCcw size={14} /> Replay
          </button>
          <div className="flex rounded-card border border-navy-600 bg-navy-800 p-1">
            {([1, 2, 4] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSpeed(s)}
                className={`rounded-card px-2.5 py-1.5 text-xs font-data ${speed === s ? "bg-accent-500 text-navy-950" : "text-ink-500"}`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      )}

      {!finished && (
        <LiveTweaks
          tactic={userSetup.tactic}
          cooldownUntil={state.shoutCooldownUntilByClub[userSetup.clubId] ?? 0}
          minute={state.minute}
          onTactic={(next) => changeTactic(userSetup.clubId, next)}
          onShout={(id) => shout(userSetup.clubId, id)}
        />
      )}
      {finished && (
        <p className="text-center text-sm text-ink-500">Building the full-time report…</p>
      )}

      {/* Floating corner icon toolbar — tap to open the corresponding panel
          as a bottom sheet, instead of three cards always stacked below the
          pitch. */}
      <div className="fixed bottom-36 right-3 z-30 flex flex-col gap-2 land:bottom-2 land:right-[302px] land:gap-1.5">
        <ToolbarIcon
          icon={<Users size={18} />}
          label="Subs"
          badge={`${userSetup.maxSubstitutions - userSetup.substitutesUsed}`}
          active={activePanel === "subs"}
          onClick={() => setActivePanel((p) => (p === "subs" ? null : "subs"))}
        />
        <ToolbarIcon
          icon={<ClipboardList size={18} />}
          label="Tactics"
          active={activePanel === "tactics"}
          onClick={() => setActivePanel((p) => (p === "tactics" ? null : "tactics"))}
        />
        <ToolbarIcon
          icon={<BarChart3 size={18} />}
          label="Stats"
          active={activePanel === "stats"}
          onClick={() => setActivePanel((p) => (p === "stats" ? null : "stats"))}
        />
      </div>

      {activePanel && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/50"
          onClick={() => setActivePanel(null)}
        >
          <div
            className="tl-card glass-panel max-h-[70vh] w-full max-w-2xl overflow-y-auto rounded-t-card rounded-b-none p-4 land:max-h-[92dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <p className="font-display text-lg text-ink-100">
                {activePanel === "subs" ? "Substitutions" : activePanel === "tactics" ? "Tactics" : "Match stats"}
              </p>
              <button onClick={() => setActivePanel(null)} className="text-ink-500"><X size={18} /></button>
            </div>

            {activePanel === "subs" && (
              <DragSubBoard
                formation={userSetup.tactic.inPossession.formation}
                onPitchIds={userSetup.startingXI}
                benchIds={userSetup.bench}
                players={world.players}
                substitutionsUsed={userSetup.substitutesUsed}
                maxSubstitutions={userSetup.maxSubstitutions}
                onSubstitute={(offId, onId, position: PositionCode) => substitute(userSetup.clubId, offId, onId, position)}
                leagueId={world.clubs[userSetup.clubId]?.leagueId ?? ""}
                clubId={userSetup.clubId}
              />
            )}

            {activePanel === "tactics" && (
              <>
                <TacticQuickChange tactic={userSetup.tactic} onChange={(next) => changeTactic(userSetup.clubId, next)} />
                <p className="mt-2 text-xs text-ink-500">
                  Opponent: {oppSetup.clubId === fixture.homeClubId ? homeClub?.name : awayClub?.name} — {oppSetup.tactic.inPossession.formation}, {oppSetup.tactic.mentality}
                </p>
              </>
            )}

            {activePanel === "stats" && (
              <div className="flex flex-col gap-4">
                <MatchAnalyticsPanel state={state} players={world.players} homeClub={homeClub} awayClub={awayClub} />
                <EventFeed events={state.events} players={world.players} homeClub={homeClub} awayClub={awayClub} homeClubId={fixture.homeClubId} />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function clubForm(world: NonNullable<ReturnType<typeof useGameStore.getState>["world"]>, clubId: string): string {
  const done = Object.values(world.fixtures)
    .filter((f) => f.status === "completed" && f.result && (f.homeClubId === clubId || f.awayClubId === clubId))
    .sort((a, b) => (a.kickoff < b.kickoff ? 1 : -1)).slice(0, 5);
  if (!done.length) return "No matches yet";
  return done.map((f) => {
    const gf = f.homeClubId === clubId ? f.result!.homeGoals : f.result!.awayGoals;
    const ga = f.homeClubId === clubId ? f.result!.awayGoals : f.result!.homeGoals;
    return gf > ga ? "W" : gf < ga ? "L" : "D";
  }).join(" ");
}

function BriefingCard({ world, fixture, onTalk }: {
  world: NonNullable<ReturnType<typeof useGameStore.getState>["world"]>;
  fixture: Fixture;
  onTalk?: (talk: TeamTalkId | null) => void;
}) {
  const userClub = world.clubs[world.userClubId]!;
  const oppId = fixture.homeClubId === world.userClubId ? fixture.awayClubId : fixture.homeClubId;
  const opp = world.clubs[oppId]!;
  const unavailable = userClub.squadIds.map((id) => world.players[id]).filter((p) => p && (p.injuryStatus || p.suspension));
  const oppUnavailable = opp.squadIds.map((id) => world.players[id]).filter((p) => p && (p.injuryStatus || p.suspension));
  const eff = computeTacticalEffectiveness(world.activeTactic, world.players, {
    dataAnalysis: userClub.facilities.dataAnalysis,
    scoutingReports: Object.keys(world.scoutingReports).length,
  });
  const oppManager = opp.managerId ? world.managers[opp.managerId] : undefined;
  const [picked, setPicked] = useState<TeamTalkId | null>(null);
  return (
    <div className="tl-card glass-panel flex flex-col gap-3 rounded-card p-4 land:gap-2">
      <div>
        <p className="text-[11px] uppercase tracking-wide text-ink-500">Pre-match briefing</p>
        <h2 className="font-display text-lg text-ink-100">{userClub.name} vs {opp.name}</h2>
        <p className="text-xs text-ink-500">{fixture.kickoff.slice(0, 10)} · {fixture.weather} · {fixture.homeClubId === world.userClubId ? "Home" : "Away"}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm land:grid-cols-4 land:text-xs">
        <div className="rounded-card bg-navy-800 p-2.5 land:p-2"><p className="text-[10px] uppercase text-ink-500">Your form</p><p className="font-data font-bold text-ink-100">{clubForm(world, userClub.id)}</p></div>
        <div className="rounded-card bg-navy-800 p-2.5 land:p-2"><p className="text-[10px] uppercase text-ink-500">{opp.shortName} form</p><p className="font-data font-bold text-ink-100">{clubForm(world, opp.id)}</p></div>
        <div className="rounded-card bg-navy-800 p-2.5 land:p-2"><p className="text-[10px] uppercase text-ink-500">Opponent style</p><p className="capitalize text-ink-100">{opp.culture.playingPhilosophy.replace("-", " ")}{oppManager ? ` · ${oppManager.tacticalTendencies.preferredFormation} · ${oppManager.tacticalTendencies.mentality.replace(/-/g, " ")}` : ""}</p></div>
        <div className="rounded-card bg-navy-800 p-2.5 land:p-2"><p className="text-[10px] uppercase text-ink-500">Tactical Effectiveness</p><p className="font-data font-bold text-positive-500">{eff.overall} <span className="text-[10px] font-normal text-ink-500">ability {eff.ability} · info {eff.nextMatchInfo} · buy-in {eff.buyIn} · understanding {eff.understanding}</span></p></div>
      </div>
      <p className="text-xs text-ink-400">
        Unavailable: {unavailable.length ? unavailable.map((p) => `${p!.lastName} (${p!.injuryStatus?.description ?? "suspended"})`).join(", ") : "none"}.
        {" "}{opp.shortName} missing: {oppUnavailable.length ? oppUnavailable.map((p) => p!.lastName).join(", ") : "none"}.
      </p>
      {onTalk && (
        <div>
          <p className="mb-1.5 text-xs font-medium text-ink-200">Team talk</p>
          <div className="flex flex-col gap-1.5 land:grid land:grid-cols-5">
            {TEAM_TALKS.map((t) => (
              <button key={t.id} title={t.blurb} onClick={() => setPicked(t.id)}
                className={`rounded-card px-3 py-2 text-left land:px-2 land:py-1.5 ${picked === t.id ? "bg-accent-500/20 ring-1 ring-accent-400" : "bg-navy-800 hover:bg-navy-700"}`}>
                <span className="block text-sm font-medium text-ink-100 land:text-[13px] land:leading-tight">“{t.label}”</span>
                <span className="block text-[11px] text-ink-500 land:hidden">{t.blurb}</span>
              </button>
            ))}
          </div>
          <button onClick={() => onTalk(picked)} disabled={!picked}
            className="mt-3 w-full rounded-card bg-gradient-to-r from-accent-500 to-accent-600 px-4 py-3 text-sm font-bold text-white shadow-glow disabled:opacity-40 active:scale-95 land:mt-2 land:py-2">
            {picked ? "Give talk & kick off" : "Pick a team talk"}
          </button>
          <button onClick={() => onTalk(null)} className="mt-1.5 w-full py-1 text-xs text-ink-500">Skip team talk</button>
        </div>
      )}
    </div>
  );
}

function ToolbarIcon({
  icon, label, badge, active, onClick,
}: { icon: React.ReactNode; label: string; badge?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`glass-panel relative flex h-12 w-12 land:h-10 land:w-10 flex-col items-center justify-center gap-0 rounded-full transition-transform duration-150 active:scale-90 ${
        active ? "ring-2 ring-accent-400" : ""
      }`}
      aria-label={label}
    >
      <span className={active ? "text-accent-400" : "text-ink-200"}>{icon}</span>
      {badge && (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-500 px-1 text-[9px] font-bold text-navy-950">
          {badge}
        </span>
      )}
    </button>
  );
}

function LiveTweaks({ tactic, cooldownUntil, minute, onTactic, onShout }: {
  tactic: TacticSetup; cooldownUntil: number; minute: number;
  onTactic: (next: TacticSetup) => void; onShout: (id: ShoutId) => void;
}) {
  const mentalities: TacticSetup["mentality"][] = ["very-defensive", "defensive", "balanced", "attacking", "very-attacking"];
  const mi = mentalities.indexOf(tactic.mentality);
  const tempos = ["slow", "normal", "fast"] as const;
  const presses = ["sit-back", "own-half", "all-over"] as const;
  const cycle = <T,>(arr: readonly T[], cur: T, dir: 1 | -1): T => arr[Math.max(0, Math.min(arr.length - 1, arr.indexOf(cur) + dir))]!;
  const btn = "rounded-card bg-navy-800 px-2.5 py-1.5 text-xs font-semibold text-ink-200 active:scale-95 disabled:opacity-40";
  return (
    <div className="glass-panel flex min-w-0 flex-nowrap items-center gap-x-2 gap-y-1.5 overflow-x-auto whitespace-nowrap rounded-card px-3 py-2 lg:flex-wrap lg:gap-x-3 land:flex-wrap land:whitespace-normal land:px-2 land:py-1.5">
      <p className="text-[11px] font-bold uppercase tracking-wide text-ink-500">Tweaks</p>
      <div className="flex flex-nowrap items-center gap-1.5">
        <span className="text-xs text-ink-400">Mentality</span>
        <button className={btn} disabled={mi <= 0} onClick={() => onTactic({ ...tactic, mentality: mentalities[mi - 1]! })}>−</button>
        <span className="min-w-24 land:min-w-16 text-center text-xs font-bold capitalize text-ink-100">{tactic.mentality.replace(/-/g, " ")}</span>
        <button className={btn} disabled={mi >= mentalities.length - 1} onClick={() => onTactic({ ...tactic, mentality: mentalities[mi + 1]! })}>+</button>
        <span className="ml-2 text-xs text-ink-400">Tempo</span>
        <button className={btn} onClick={() => onTactic({ ...tactic, inPossession: { ...tactic.inPossession, instructions: { ...tactic.inPossession.instructions, tempo: cycle(tempos, tactic.inPossession.instructions.tempo, -1) } } })}>−</button>
        <span className="min-w-14 land:min-w-10 text-center text-xs font-bold capitalize text-ink-100">{tactic.inPossession.instructions.tempo}</span>
        <button className={btn} onClick={() => onTactic({ ...tactic, inPossession: { ...tactic.inPossession, instructions: { ...tactic.inPossession.instructions, tempo: cycle(tempos, tactic.inPossession.instructions.tempo, 1) } } })}>+</button>
        <span className="ml-2 text-xs text-ink-400">Pressing</span>
        <button className={btn} onClick={() => onTactic({ ...tactic, outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, closingDown: cycle(presses, tactic.outOfPossession.instructions.closingDown, -1) } } })}>−</button>
        <span className="min-w-20 land:min-w-14 text-center text-xs font-bold capitalize text-ink-100">{tactic.outOfPossession.instructions.closingDown.replace(/-/g, " ")}</span>
        <button className={btn} onClick={() => onTactic({ ...tactic, outOfPossession: { ...tactic.outOfPossession, instructions: { ...tactic.outOfPossession.instructions, closingDown: cycle(presses, tactic.outOfPossession.instructions.closingDown, 1) } } })}>+</button>
      </div>
      <div className="flex flex-nowrap gap-1.5">
        {SHOUTS.map((sh) => (
          <button key={sh.id} title={sh.blurb} disabled={cooldownUntil > minute} onClick={() => onShout(sh.id)}
            className="rounded-card bg-gradient-to-r from-pulse-500 to-accent-500 px-3 py-1.5 text-xs font-bold text-white active:scale-95 disabled:opacity-40">
            {sh.label}{cooldownUntil > minute ? ` (${cooldownUntil - minute}')` : ""}
          </button>
        ))}
        
      </div>
    </div>
  );
}

function TacticQuickChange({ tactic, onChange }: { tactic: TacticSetup; onChange: (next: TacticSetup) => void }) {
  const mentalities: TacticSetup["mentality"][] = ["very-defensive", "defensive", "balanced", "attacking", "very-attacking"];
  return (
    <div className="rounded-card border border-navy-600 bg-navy-900 p-3">
      <p className="mb-2 text-sm font-medium text-ink-100">Live mentality change</p>
      <div className="flex flex-nowrap gap-1.5">
        {mentalities.map((m) => (
          <button
            key={m}
            onClick={() => onChange({ ...tactic, mentality: m, familiarity: Math.max(0, tactic.familiarity - 8) })}
            className={`rounded-card px-2.5 py-1 text-xs transition-colors duration-150 ${
              tactic.mentality === m ? "bg-accent-500 text-white font-semibold" : "bg-navy-800 text-ink-300"
            }`}
          >
            {m.replace("-", " ")}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] text-ink-500">Changing mid-match costs some tactic familiarity.</p>
    </div>
  );
}
