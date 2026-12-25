// ============================================================================
// Realistic Premier League-scale economy. One source of truth for wages and
// club finances, used by new-save creation AND by save migration (old saves
// had flat ~£7k/wk wages against a £4.5M/wk wage budget and a £259.8M
// transfer kitty — decisions never bit). Everything is anchored on player
// currentAbility (roughly 90–190 in the seed data) and league tier.
// ============================================================================
import type { Club, Player } from "@/domain/types";

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

// Weekly wage by ability tier, interpolated between anchors:
// stars £250–350k, established regulars £95–170k, squad players £30–80k,
// fringe/youth £6–20k. Tier-2 clubs pay ~55% of the top-flight rate.
const WAGE_ANCHORS: [number, number][] = [
  [85, 1_500], [95, 3_500], [105, 7_000], [115, 15_000], [125, 32_000],
  [135, 58_000], [145, 98_000], [155, 155_000], [165, 225_000],
  [175, 305_000], [185, 375_000], [195, 430_000],
];

export function wageForAbility(currentAbility: number, leagueTier = 1): number {
  const ca = clamp(currentAbility, 80, 200);
  let wage = WAGE_ANCHORS[WAGE_ANCHORS.length - 1]![1];
  for (let i = 1; i < WAGE_ANCHORS.length; i++) {
    const [caHi, wageHi] = WAGE_ANCHORS[i]!;
    if (ca <= caHi) {
      const [caLo, wageLo] = WAGE_ANCHORS[i - 1]!;
      wage = wageLo + ((ca - caLo) / (caHi - caLo)) * (wageHi - wageLo);
      break;
    }
  }
  const tierFactor = leagueTier >= 2 ? 0.55 : 1;
  // Round to nearest £500 so contracts read like real ones.
  return Math.round((wage * tierFactor) / 500) * 500;
}

export function managerWageForReputation(reputation: number, leagueTier = 1): number {
  const base = clamp((reputation - 75) * 2_400, 12_000, 230_000);
  return Math.round((base * (leagueTier >= 2 ? 0.45 : 1)) / 500) * 500;
}

export interface ClubFinanceSeed {
  balance: number;
  transferBudget: number;
  wageBudgetWeekly: number;
  wageBudgetUsedWeekly: number;
  sponsorshipWeekly: number;
  broadcastIncomeSeasonal: number;
  matchdayIncomeSeasonal: number;
}

// Club stature from the best XI's average ability — the seed data's manager
// reputation doesn't track club size (Arsenal 163 vs Man City 142), but squad
// quality does. Arsenal/Liverpool/City top-XI ≈ 164, promoted sides ≈ 118.
export function topXiAverageAbility(squad: Player[]): number {
  if (!squad.length) return 110;
  const sorted = [...squad].sort((a, b) => b.currentAbility - a.currentAbility);
  const xi = sorted.slice(0, 11);
  return xi.reduce((a, p) => a + p.currentAbility, 0) / xi.length;
}

export function clubFinanceSeed(
  squad: Player[],
  stadiumCapacity: number,
  leagueTier: number,
  startDate: string
): ClubFinanceSeed & { sponsorships: Club["finance"]["sponsorships"] } {
  const avg = topXiAverageAbility(squad);
  const stature = clamp((avg - 105) / 62, 0, 1.05); // 0 = minnow, ~1 = elite
  const wageUsed = squad.reduce((a, p) => a + (p.contract?.wageWeekly ?? 0), 0);

  const transferBudget = Math.round(
    leagueTier >= 2
      ? clamp(Math.pow(stature, 2) * 28_000_000, 1_500_000, 30_000_000)
      : clamp(Math.pow(stature, 2.1) * 105_000_000, 8_000_000, 125_000_000)
  );
  // Wage budget sits just above current spend (~12% headroom) so one star
  // signing is possible but the wage bill is a real constraint.
  const wageBudgetWeekly = Math.round((wageUsed * 1.12) / 1000) * 1000;
  const broadcastIncomeSeasonal = Math.round(
    leagueTier >= 2
      ? clamp(6_000_000 + stature * 14_000_000, 5_000_000, 22_000_000)
      : clamp(92_000_000 + stature * 68_000_000, 90_000_000, 165_000_000)
  );
  const homeLeagueGames = leagueTier >= 2 ? 23 : 19;
  const avgTicket = leagueTier >= 2 ? 32 : 58;
  const matchdayIncomeSeasonal = Math.round(stadiumCapacity * 0.92 * avgTicket * homeLeagueGames);
  const sponsorshipWeekly = Math.round(
    clamp(Math.pow(stature, 2) * 950_000, leagueTier >= 2 ? 12_000 : 45_000, 1_000_000) / 500
  ) * 500;

  const expiry = new Date(startDate);
  expiry.setFullYear(expiry.getFullYear() + 3);

  return {
    // Cash in hand covers the transfer kitty plus a small buffer — fees are
    // checked against both budget and balance.
    balance: Math.round(transferBudget * 1.15),
    transferBudget,
    wageBudgetWeekly,
    wageBudgetUsedWeekly: wageUsed,
    sponsorshipWeekly,
    broadcastIncomeSeasonal,
    matchdayIncomeSeasonal,
    sponsorships: [{
      name: "Shirt sponsor", type: "shirt" as const,
      incomeWeekly: sponsorshipWeekly, expiryDate: expiry.toISOString().slice(0, 10),
    }],
  };
}

// Season profit/loss ACCRUED TO DATE — broadcast and matchday income land
// across the season (per match played), they are not banked on day one.
// At season start this is ~£0; it grows as fixtures are played.
export function seasonProfitToDate(
  club: Club,
  playedLeagueMatches: number,
  totalLeagueMatches: number,
  homeLeagueMatchesPlayed: number,
  weeksElapsed: number
): number {
  const broadcastAccrued = totalLeagueMatches > 0
    ? club.finance.broadcastIncomeSeasonal * (playedLeagueMatches / totalLeagueMatches) : 0;
  const homeTotal = Math.max(1, Math.round(totalLeagueMatches / 2));
  const matchdayAccrued = club.finance.matchdayIncomeSeasonal * (homeLeagueMatchesPlayed / homeTotal);
  const sponsorshipAccrued = club.finance.sponsorships.reduce((a, s) => a + s.incomeWeekly, 0) * weeksElapsed;
  const wagesAccrued = club.finance.wageBudgetUsedWeekly * weeksElapsed;
  // Non-wage operating costs (staff, academy, stadium, travel) run at
  // roughly a third of accrued revenue at real top-flight clubs.
  const operatingAccrued = (broadcastAccrued + matchdayAccrued + sponsorshipAccrued) * 0.33;
  return Math.round(broadcastAccrued + matchdayAccrued + sponsorshipAccrued - wagesAccrued - operatingAccrued);
}
