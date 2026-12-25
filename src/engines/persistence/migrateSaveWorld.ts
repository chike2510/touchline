// ============================================================================
// Save migration — the tactic data shape has changed more than once during
// development (single formation -> dual in/out-of-possession shapes ->
// added defensiveWidth, etc.). A save written before any of those changes
// will crash the moment the UI reads a field that doesn't exist on it.
//
// Rather than hand-patch each historical shape (which just means the next
// schema change breaks old saves again), this validates the tactic against
// a handful of representative leaf fields from the *current* shape. If
// anything's missing, it fully regenerates the tactic from the two pieces
// of information that survive every schema version — the formation string
// and the starting XI's player ids (the keys of `playerRoles` never change
// meaning) — via the same builder AI tactics use. Fine-tuned slider/role
// settings from a stale save are lost in that case, but the save loads
// instead of crashing, which is the trade worth making.
// ============================================================================
import type { SaveGameWorld, TacticSetup } from "@/domain/types";
import { buildTacticFromStyle } from "@/engines/tactics/aiTactics";
import { wageForAbility, managerWageForReputation, clubFinanceSeed } from "@/engines/finance/economy";
import { generateCompetitions, progressCompetitions } from "@/engines/world/competitions";

function isValidTacticShape(t: unknown): t is TacticSetup {
  if (!t || typeof t !== "object") return false;
  const x = t as Record<string, any>;
  return (
    typeof x.tacticalStyleId === "string" &&
    typeof x.inPossession?.formation === "string" &&
    typeof x.inPossession?.instructions?.tempo === "string" &&
    typeof x.outOfPossession?.formation === "string" &&
    typeof x.outOfPossession?.instructions?.defensiveWidth === "string" &&
    typeof x.attack?.finalThirdCrossing === "string" &&
    typeof x.transition?.counterAttackSpeed === "string" &&
    x.playerRoles && typeof x.playerRoles === "object" &&
    Object.keys(x.playerRoles).length > 0
  );
}

function migrateTacticSetup(raw: unknown): TacticSetup {
  if (isValidTacticShape(raw)) return raw;

  const x = (raw ?? {}) as Record<string, any>;
  const formation: string = x.inPossession?.formation ?? x.formation ?? "4-3-3";
  const startingXI: string[] = Object.keys(x.playerRoles ?? {});
  const name: string = typeof x.name === "string" ? x.name : "Starting XI";
  const rebuilt = buildTacticFromStyle("clean-slate", formation, startingXI, name);
  // Preserve familiarity if the old shape had a plausible value; otherwise
  // the fresh tactic's own (lower) default stands.
  if (typeof x.familiarity === "number" && x.familiarity >= 0 && x.familiarity <= 100) {
    rebuilt.familiarity = x.familiarity;
  }
  return rebuilt;
}

// Call on every save load (auto-load and manual load both funnel through
// here) — mutates nothing on disk, just normalizes the in-memory object the
// rest of the app reads from. The next autosave/manual save will persist
// the migrated shape, so the fix-up only ever needs to run once per save.
// Old saves were created on a flat economy (every player ~£7k/wk, wage
// budget £4.5M/wk, £259.8M transfer kitty). Detect that scale — a star
// (CA 150+) on under £25k/wk only exists in the old model — and rebalance
// wages/budgets in place. Money already spent stays spent: budgets and
// balance are clamped DOWN to the new scale, never topped up.
function rebalanceEconomyIfOldScale(world: SaveGameWorld): void {
  const oldScale = Object.values(world.players).some(
    (pl) => pl.currentAbility >= 150 && (pl.contract?.wageWeekly ?? Infinity) < 25_000
  );
  if (!oldScale) return;
  for (const club of Object.values(world.clubs)) {
    const tier = world.leagues[club.leagueId]?.tier ?? 1;
    const squad = club.squadIds.map((id) => world.players[id]).filter(Boolean);
    for (const pl of squad) {
      if (pl!.contract) pl!.contract.wageWeekly = wageForAbility(pl!.currentAbility, tier);
    }
    const seed = clubFinanceSeed(squad as never, club.stadium.capacity, tier, world.currentDate);
    club.finance.wageBudgetUsedWeekly = seed.wageBudgetUsedWeekly;
    club.finance.wageBudgetWeekly = seed.wageBudgetWeekly;
    club.finance.transferBudget = Math.min(club.finance.transferBudget, seed.transferBudget);
    club.finance.balance = Math.min(club.finance.balance, seed.balance);
    club.finance.broadcastIncomeSeasonal = seed.broadcastIncomeSeasonal;
    club.finance.matchdayIncomeSeasonal = seed.matchdayIncomeSeasonal;
    club.finance.sponsorships = seed.sponsorships;
  }
  for (const mgr of Object.values(world.managers)) {
    if (mgr.contract && mgr.contract.wageWeekly < 12_000) {
      const tier = mgr.clubId ? world.leagues[world.clubs[mgr.clubId]?.leagueId ?? ""]?.tier ?? 1 : 1;
      mgr.contract.wageWeekly = managerWageForReputation(mgr.reputation, tier);
    }
  }
}

// Saves created before cups/Europe existed get the full competition set
// for the current season, fast-forwarded to today: rounds already past
// are simulated (including the user's ties, so brackets stay coherent),
// rounds still ahead are drawn and playable.
function addCompetitionsIfMissing(world: SaveGameWorld): void {
  if (world.competitions && Object.keys(world.competitions).length > 0) return;
  const leagueFixtures = Object.values(world.fixtures).filter((f) => f.leagueId);
  if (!leagueFixtures.length) return;
  const seasonStart = leagueFixtures.reduce(
    (min, f) => (f.kickoff.slice(0, 10) < min ? f.kickoff.slice(0, 10) : min),
    leagueFixtures[0]!.kickoff.slice(0, 10)
  );
  generateCompetitions(world, seasonStart);
  for (let i = 0; i < 16; i++) {
    const overdue = Object.values(world.fixtures).some(
      (f) => f.competitionId && f.status === "scheduled" && f.kickoff.slice(0, 10) < world.currentDate
    );
    progressCompetitions(world);
    if (!overdue) break;
  }
}

export function migrateSaveWorld(world: SaveGameWorld): SaveGameWorld {
  rebalanceEconomyIfOldScale(world);
  addCompetitionsIfMissing(world);
  return {
    ...world,
    activeTactic: migrateTacticSetup(world.activeTactic),
    savedTactics: (world.savedTactics ?? []).map(migrateTacticSetup),
  };
}
