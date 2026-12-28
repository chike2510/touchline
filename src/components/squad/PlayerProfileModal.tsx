"use client";
import { useGameStore } from "@/state/gameStore";
import { PlayerProfilePanel } from "@/components/squad/PlayerProfilePanel";

export function PlayerProfileModal() {
  const world = useGameStore((s) => s.world);
  const viewingPlayerId = useGameStore((s) => s.viewingPlayerId);
  const closePlayerProfile = useGameStore((s) => s.closePlayerProfile);

  if (!viewingPlayerId || !world) return null;
  const player = world.players[viewingPlayerId];
  if (!player) return null;
  const playerLeagueId = player.clubId ? world.clubs[player.clubId]?.leagueId ?? "" : "";

  return (
    <div
      className="tl-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 land:items-center"
      onClick={closePlayerProfile}
    >
      <div data-testid="player-profile-sheet" className="tl-sheet-in max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-card land:max-h-[92dvh]" onClick={(e) => e.stopPropagation()}>
        <PlayerProfilePanel player={player} leagueId={playerLeagueId} onClose={closePlayerProfile} />
      </div>
    </div>
  );
}
