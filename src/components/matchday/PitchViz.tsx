"use client";
import { useMemo } from "react";
import type { MatchEvent, TeamMatchSetup } from "@/engines/match/matchTypes";
import type { ID, Player } from "@/domain/types";
import { resolveShapeCoords } from "@/engines/tactics/positionCoords";

// FM-style flat 2D match view (replaces the old tilted "3D" stage, which
// read as fake): top-down pitch at real proportions (105x68), mow stripes,
// full markings, club-colour discs with shirt numbers and surname labels.
// Movement is believable rather than literal tracking: the team in
// possession stretches into its in-possession shape and shifts toward the
// ball as the attack builds through the thirds; the defending team drops
// into its out-of-possession shape, compresses toward the ball side, and
// its nearest players press the carrier. Chances/goals pull the ball (and
// both shapes) into the attacking box, synced to the event minute.

function seededFraction(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function shirtNumberFor(playerId: ID): number {
  let h = 0;
  for (let i = 0; i < playerId.length; i++) h = (Math.imul(31, h) + playerId.charCodeAt(i)) | 0;
  return (Math.abs(h) % 99) + 1;
}

const W = 105;
const H = 68;

interface Dot { playerId: ID; x: number; y: number; player?: Player; isGk: boolean }

function teamDots(
  setup: TeamMatchSetup,
  players: Record<ID, Player>,
  minute: number,
  side: "home" | "away",
  hasBall: boolean,
  ball: { x: number; y: number }
): Dot[] {
  const shape = hasBall ? setup.tactic.inPossession : setup.tactic.outOfPossession;
  // Resolved coords include manually dragged custom positions, so the
  // shape the manager drew on the Formation tab is the shape on matchday.
  const coords = resolveShapeCoords(shape);
  // In possession the shape stretches up the pitch; out of possession it
  // stays compact and anchored toward its own goal.
  const stretch = hasBall ? 0.94 : 0.76;
  const anchor = hasBall ? 2 : 1;
  return setup.startingXI.map((playerId, i) => {
    const c = coords[i] ?? { x: 50, y: 50 };
    const adv = anchor + (c.y / 100) * W * stretch; // metres from own goal
    const baseX = side === "home" ? adv : W - adv;
    const baseY = 3 + (c.x / 100) * (H - 6);
    // Whole shape slides toward the ball (more for players near it), and
    // compresses laterally toward the ball side — the classic FM "team
    // shifts as one" look. GKs stay home.
    const isGk = i === 0 || players[playerId]?.positions[0] === "GK";
    const pull = isGk ? 0.04 : hasBall ? 0.22 : 0.3;
    const jitterX = (seededFraction(minute * 3.1 + i * 7 + (side === "away" ? 40 : 0)) - 0.5) * 2.4;
    const jitterY = (seededFraction(minute * 5.3 + i * 11 + (side === "away" ? 40 : 0)) - 0.5) * 2.4;
    const x = Math.max(1.5, Math.min(W - 1.5, baseX + (ball.x - baseX) * pull * 0.55 + jitterX));
    const y = Math.max(2, Math.min(H - 2, baseY + (ball.y - baseY) * pull * 0.4 + jitterY));
    return { playerId, x, y, player: players[playerId], isGk };
  });
}

export function PitchViz({
  minute, possessionHome, lastEvent, homeSetup, awaySetup, players,
  homeColor = "#F5C445", awayColor = "#FF5A6E", homeName = "Home", awayName = "Away",
}: {
  minute: number; possessionHome: number; lastEvent: MatchEvent | undefined;
  homeSetup: TeamMatchSetup; awaySetup: TeamMatchSetup; players: Record<ID, Player>;
  homeColor?: string; awayColor?: string; homeName?: string; awayName?: string;
}) {
  // Who has the ball this minute, weighted by running possession share —
  // but a chance/goal/corner event pins possession to the attacking team.
  const eventThisMinute = lastEvent && lastEvent.minute === minute ? lastEvent : undefined;
  const homeHasBall = useMemo(() => {
    if (eventThisMinute?.clubId) return eventThisMinute.clubId === homeSetup.clubId;
    return seededFraction(minute * 2.7) < possessionHome / 100;
  }, [minute, possessionHome, eventThisMinute, homeSetup.clubId]);

  const ball = useMemo(() => {
    const attackingRight = homeHasBall;
    const dir = attackingRight ? 1 : -1;
    const ownGoalX = attackingRight ? 0 : W;
    if (eventThisMinute?.type === "goal") {
      return { x: ownGoalX + dir * (W - 1.2), y: H / 2 + (seededFraction(minute) - 0.5) * 6 };
    }
    if (eventThisMinute?.type === "chance-created" || eventThisMinute?.type === "chance-missed" || eventThisMinute?.type === "penalty-awarded") {
      return { x: ownGoalX + dir * (W - 13), y: H / 2 + (seededFraction(minute * 1.3) - 0.5) * 22 };
    }
    if (eventThisMinute?.type === "corner") {
      return { x: ownGoalX + dir * (W - 1), y: seededFraction(minute) > 0.5 ? 1.5 : H - 1.5 };
    }
    // Build-up: progress cycles through the thirds over a few minutes so
    // attacks visibly develop instead of teleporting.
    const cycle = (minute * 0.34 + seededFraction(Math.floor(minute / 3)) * 0.4) % 1;
    const progress = 0.18 + cycle * 0.62; // own third -> final third
    const x = ownGoalX + dir * progress * W;
    const y = H / 2 + Math.sin(minute * 1.15) * H * 0.3;
    return { x: Math.max(2, Math.min(W - 2, x)), y: Math.max(3, Math.min(H - 3, y)) };
  }, [minute, homeHasBall, eventThisMinute]);

  const homeDots = useMemo(
    () => teamDots(homeSetup, players, minute, "home", homeHasBall, ball),
    [homeSetup, players, minute, homeHasBall, ball]
  );
  const awayDots = useMemo(
    () => teamDots(awaySetup, players, minute, "away", !homeHasBall, ball),
    [awaySetup, players, minute, homeHasBall, ball]
  );

  // Ball carrier = nearest outfield player of the team in possession;
  // nearest defender presses toward him.
  const carrierId = useMemo(() => {
    const dots = (homeHasBall ? homeDots : awayDots).filter((d) => !d.isGk);
    let best: Dot | undefined; let bestDist = Infinity;
    for (const d of dots) {
      const dist = (d.x - ball.x) ** 2 + (d.y - ball.y) ** 2;
      if (dist < bestDist) { bestDist = dist; best = d; }
    }
    return best?.playerId;
  }, [homeHasBall, homeDots, awayDots, ball]);

  const isGoal = eventThisMinute?.type === "goal";

  const renderDots = (dots: Dot[], color: string, keyPrefix: string) =>
    dots.map((d) => {
      const surname = (d.player?.commonName ?? d.player?.lastName ?? "").slice(0, 12);
      const isCarrier = d.playerId === carrierId;
      return (
        <g
          key={`${keyPrefix}-${d.playerId}`}
          transform={`translate(${d.x} ${d.y})`}
          style={{ transition: "transform 0.85s linear" }}
        >
          {isCarrier && <circle r={2.5} fill="none" stroke="#FFFFFF" strokeWidth={0.35} opacity={0.9} />}
          <circle
            r={d.isGk ? 1.85 : 1.65}
            fill={d.isGk ? "#111827" : color}
            stroke="#FFFFFF"
            strokeWidth={0.32}
          />
          <text textAnchor="middle" dominantBaseline="central" fontSize="1.7" fontWeight="800" fill="#FFFFFF"
            style={{ paintOrder: "stroke", stroke: "rgba(0,0,0,0.45)", strokeWidth: 0.35 }}>
            {shirtNumberFor(d.playerId)}
          </text>
          {surname && (
            <text
              textAnchor="middle" y={3.6} fontSize="2.05" fontWeight="700" fill="#FFFFFF"
              style={{ paintOrder: "stroke", stroke: "rgba(4,20,10,0.85)", strokeWidth: 0.7, letterSpacing: "0.02em" }}
            >
              {surname}
            </text>
          )}
        </g>
      );
    });

  return (
    <div className="flex h-full min-h-0 items-center justify-center overflow-hidden rounded-card bg-[#175c31] ring-1 ring-black/40">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="block h-full w-full" role="img"
        aria-label={`2D match view: ${homeName} vs ${awayName}, minute ${minute}`}>
        {/* Mow stripes */}
        {Array.from({ length: 14 }, (_, i) => (
          <rect key={i} x={(W / 14) * i} y={0} width={W / 14} height={H}
            fill={i % 2 === 0 ? "#1d6b3a" : "#1a6134"} />
        ))}
        {/* Markings */}
        <g fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth={0.28}>
          <rect x={1} y={1} width={W - 2} height={H - 2} />
          <line x1={W / 2} y1={1} x2={W / 2} y2={H - 1} />
          <circle cx={W / 2} cy={H / 2} r={9.15} />
          {/* Boxes: penalty 16.5m, six-yard 5.5m */}
          <rect x={1} y={H / 2 - 20.16} width={16.5} height={40.32} />
          <rect x={W - 17.5} y={H / 2 - 20.16} width={16.5} height={40.32} />
          <rect x={1} y={H / 2 - 9.16} width={5.5} height={18.32} />
          <rect x={W - 6.5} y={H / 2 - 9.16} width={5.5} height={18.32} />
          <path d={`M 17.5 ${H / 2 - 7.3} A 9.15 9.15 0 0 1 17.5 ${H / 2 + 7.3}`} />
          <path d={`M ${W - 17.5} ${H / 2 - 7.3} A 9.15 9.15 0 0 0 ${W - 17.5} ${H / 2 + 7.3}`} />
          {/* Corner arcs */}
          <path d="M 1 2 A 1 1 0 0 0 2 1" /><path d={`M ${W - 2} 1 A 1 1 0 0 0 ${W - 1} 2`} />
          <path d={`M 1 ${H - 2} A 1 1 0 0 1 2 ${H - 1}`} /><path d={`M ${W - 2} ${H - 1} A 1 1 0 0 1 ${W - 1} ${H - 2}`} />
        </g>
        <g fill="rgba(255,255,255,0.85)">
          <circle cx={W / 2} cy={H / 2} r={0.45} />
          <circle cx={12} cy={H / 2} r={0.45} />
          <circle cx={W - 12} cy={H / 2} r={0.45} />
        </g>
        {/* Goals */}
        <rect x={0} y={H / 2 - 3.66} width={1} height={7.32} fill="#E5E7EB" />
        <rect x={W - 1} y={H / 2 - 3.66} width={1} height={7.32} fill="#E5E7EB" />

        {renderDots(homeDots, homeColor, "h")}
        {renderDots(awayDots, awayColor, "a")}

        {/* Ball */}
        <circle
          cx={ball.x} cy={ball.y} r={isGoal ? 1.5 : 0.95}
          fill={isGoal ? "#F5C445" : "#FFFFFF"} stroke="rgba(0,0,0,0.55)" strokeWidth={0.22}
          style={{ transition: "cx 0.85s linear, cy 0.85s linear, r 0.25s" }}
        />
      </svg>
    </div>
  );
}
