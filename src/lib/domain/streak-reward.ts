import type { Db } from "../db";
import { beijingToday, shiftDate } from "./beijing-date";

/** 连续打卡里程碑步长：每 5 天一个奖励点。 */
export const STREAK_MILESTONE_STEP = 5;
/** 奖励基数窗口：里程碑日及其前 4 个打卡日。 */
export const STREAK_REWARD_WINDOW_DAYS = 5;
/** 默认奖励比例（百分比）；可用 STREAK_REWARD_PERCENT 覆盖。 */
export const DEFAULT_STREAK_REWARD_PERCENT = 30;

export interface PendingStreakReward {
  id: number;
  achievedOn: string;
  streakDays: number;
  baseStars: number;
  stars: number;
  /** 生成时的奖励比例快照；之后改 .env 不影响这一条 */
  percent: number;
}

export interface ClaimedStreakRewards {
  claimedCount: number;
  claimedStars: number;
}

/** 非法/缺失一律回退默认值；允许 0–100 的小数（如 25.5）。 */
export function parseStreakRewardPercent(raw: string | undefined): number {
  if (raw == null || raw.trim() === "") return DEFAULT_STREAK_REWARD_PERCENT;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    return DEFAULT_STREAK_REWARD_PERCENT;
  }
  return value;
}

export function streakRewardPercent(
  env: Record<string, string | undefined> = process.env
): number {
  return parseStreakRewardPercent(env.STREAK_REWARD_PERCENT);
}

/** 以 date 为终点（含当天）往前数连续有 run 入账的天数。 */
export function consecutiveRunDaysEndingOn(
  db: Db,
  accountId: string,
  date: string
): number {
  const rows = db
    .prepare(
      `SELECT DISTINCT occurred_on AS date
       FROM star_ledger
       WHERE account_id = ? AND kind = 'run' AND occurred_on <= ?
       ORDER BY occurred_on DESC`
    )
    .all(accountId, date) as Array<{ date: string }>;
  let streak = 0;
  let cursor = date;
  for (const row of rows) {
    if (row.date !== cursor) break;
    streak += 1;
    cursor = shiftDate(cursor, -1);
  }
  return streak;
}

export function runStarsBetween(
  db: Db,
  accountId: string,
  start: string,
  end: string
): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(stars), 0) AS total
       FROM star_ledger
       WHERE account_id = ? AND kind = 'run' AND occurred_on BETWEEN ? AND ?`
    )
    .get(accountId, start, end) as { total: number };
  return row.total;
}

export function pendingStreakRewards(
  db: Db,
  accountId: string
): PendingStreakReward[] {
  const rows = db
    .prepare(
      `SELECT id, achieved_on, streak_days, base_stars, stars, percent
       FROM streak_rewards
       WHERE account_id = ? AND status = 'pending'
       ORDER BY achieved_on, id`
    )
    .all(accountId) as Array<{
    id: number;
    achieved_on: string;
    streak_days: number;
    base_stars: number;
    stars: number;
    percent: number;
  }>;
  return rows.map((row) => ({
    id: row.id,
    achievedOn: row.achieved_on,
    streakDays: row.streak_days,
    baseStars: row.base_stars,
    stars: row.stars,
    percent: row.percent,
  }));
}

/** 日历用：达成日（pending / claimed）的集合；settled 的 0 星里程碑不标记。 */
export function rewardedDaysInRange(
  db: Db,
  accountId: string,
  start: string,
  end: string
): Set<string> {
  const rows = db
    .prepare(
      `SELECT DISTINCT achieved_on AS date
       FROM streak_rewards
       WHERE account_id = ? AND status IN ('pending', 'claimed')
         AND achieved_on BETWEEN ? AND ?`
    )
    .all(accountId, start, end) as Array<{ date: string }>;
  return new Set(rows.map((row) => row.date));
}

/** 已领取奖励在指定日期区间的星星合计（按领取日）。 */
export function claimedRewardStarsBetween(
  db: Db,
  accountId: string,
  start: string,
  end: string
): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(stars), 0) AS total
       FROM star_ledger
       WHERE account_id = ? AND kind = 'reward' AND occurred_on BETWEEN ? AND ?`
    )
    .get(accountId, start, end) as { total: number };
  return row.total;
}

/**
 * 完整练习入账后调用：当天第一轮、连续打卡达到 5 的倍数时生成一条奖励。
 * 返回 null 表示未达到里程碑、已生成过，或金额为 0（写 settled 防重复）。
 */
export function createStreakRewardIfEligible(
  db: Db,
  input: { accountId: string; achievedOn: string; percent?: number }
): PendingStreakReward | null {
  const streakDays = consecutiveRunDaysEndingOn(
    db,
    input.accountId,
    input.achievedOn
  );
  if (streakDays === 0 || streakDays % STREAK_MILESTONE_STEP !== 0) return null;

  const exists = db
    .prepare(
      "SELECT 1 AS ok FROM streak_rewards WHERE account_id = ? AND achieved_on = ?"
    )
    .get(input.accountId, input.achievedOn);
  if (exists) return null;

  const start = shiftDate(
    input.achievedOn,
    -(STREAK_REWARD_WINDOW_DAYS - 1)
  );
  const baseStars = runStarsBetween(
    db,
    input.accountId,
    start,
    input.achievedOn
  );
  const percent = input.percent ?? streakRewardPercent();
  const stars = Math.round((baseStars * percent) / 100);
  const status = stars > 0 ? "pending" : "settled";

  const info = db
    .prepare(
      `INSERT OR IGNORE INTO streak_rewards
         (account_id, achieved_on, streak_days, base_stars, stars, percent, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.accountId,
      input.achievedOn,
      streakDays,
      baseStars,
      stars,
      percent,
      status
    );
  if (info.changes !== 1 || status !== "pending") return null;

  return {
    id: Number(info.lastInsertRowid),
    achievedOn: input.achievedOn,
    streakDays,
    baseStars,
    stars,
    percent,
  };
}

/**
 * 领取全部待领奖励：逐条条件更新后写奖励账本，事务内完成。
 * 并发/重试时只有真正把 pending 改成 claimed 的那次会入账，保证幂等。
 */
export function claimPendingStreakRewards(
  db: Db,
  accountId: string,
  now: Date = new Date()
): ClaimedStreakRewards {
  const claimedOn = beijingToday(now);
  const mark = db.prepare(
    `UPDATE streak_rewards
     SET status = 'claimed', claimed_at = datetime('now')
     WHERE id = ? AND account_id = ? AND status = 'pending'`
  );
  const insertLedger = db.prepare(
    `INSERT INTO star_ledger
       (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
     VALUES (?, 'reward', 'streak-reward', NULL, ?, ?, 0, ?, NULL)`
  );
  const rows = db
    .prepare(
      `SELECT id, stars FROM streak_rewards
       WHERE account_id = ? AND status = 'pending'
       ORDER BY achieved_on, id`
    )
    .all(accountId) as Array<{ id: number; stars: number }>;

  const run = db.transaction(() => {
    let claimedCount = 0;
    let claimedStars = 0;
    for (const row of rows) {
      const info = mark.run(row.id, accountId);
      if (info.changes !== 1) continue;
      insertLedger.run(accountId, row.stars, row.stars, claimedOn);
      claimedCount += 1;
      claimedStars += row.stars;
    }
    return { claimedCount, claimedStars };
  });
  return run();
}
