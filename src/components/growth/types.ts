// Mirrors the server GrowthSnapshot in src/lib/domain/growth.ts.
export interface GrowthDay {
  date: string;
  stars: number;
  checkedIn: boolean;
  partial: boolean;
  /** 当天达成连击奖励，日历显示 🎁 */
  rewarded: boolean;
}

export interface PendingStreakReward {
  id: number;
  achievedOn: string;
  streakDays: number;
  baseStars: number;
  stars: number;
  percent: number;
}

export interface GrowthBalance {
  date: string;
  balance: number;
}

export interface GrowthSnapshot {
  totalStars: number;
  streakDays: number;
  launchMonth: string;
  launchDate: string;
  month: string;
  isCurrentMonth: boolean;
  preLaunch: boolean;
  monthStars: number;
  days: GrowthDay[];
  balances: GrowthBalance[];
  pendingRewards: PendingStreakReward[];
}
