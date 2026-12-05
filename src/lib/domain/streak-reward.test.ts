import { describe, expect, it } from "vitest";
import { setupDb } from "@/lib/testing/auth-test-utils";
import { shiftDate } from "./beijing-date";
import {
  claimPendingStreakRewards,
  claimedRewardStarsBetween,
  consecutiveRunDaysEndingOn,
  createStreakRewardIfEligible,
  DEFAULT_STREAK_REWARD_PERCENT,
  parseStreakRewardPercent,
  pendingStreakRewards,
  rewardedDaysInRange,
  runStarsBetween,
  streakRewardPercent,
} from "./streak-reward";

function setupRewardDb() {
  const db = setupDb("ra-streak-reward");
  const insert = db.prepare(
    "INSERT INTO accounts (id, email, password_hash) VALUES (?, ?, 'x')"
  );
  insert.run("acct-a", "a@test.com");
  insert.run("acct-b", "b@test.com");
  return db;
}

let runSeq = 0;
function addRun(
  db: ReturnType<typeof setupDb>,
  date: string,
  stars: number,
  accountId = "acct-a"
): void {
  runSeq += 1;
  db.prepare(
    `INSERT INTO star_ledger
       (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
     VALUES (?, 'run', 'u1', ?, ?, ?, 0, ?, NULL)`
  ).run(accountId, `run-${date}-${runSeq}`, stars, stars, date);
}

function addConsecutiveRuns(
  db: ReturnType<typeof setupDb>,
  endDate: string,
  count: number,
  stars = 10,
  accountId = "acct-a"
): void {
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    addRun(db, shiftDate(endDate, -offset), stars, accountId);
  }
}

function rewardRows(db: ReturnType<typeof setupDb>) {
  return db
    .prepare(
      `SELECT achieved_on, streak_days, base_stars, stars, percent, status
       FROM streak_rewards ORDER BY achieved_on`
    )
    .all() as Array<{
    achieved_on: string;
    streak_days: number;
    base_stars: number;
    stars: number;
    percent: number;
    status: string;
  }>;
}

describe("parseStreakRewardPercent", () => {
  it("缺省/空串回退 30", () => {
    expect(parseStreakRewardPercent(undefined)).toBe(DEFAULT_STREAK_REWARD_PERCENT);
    expect(parseStreakRewardPercent("")).toBe(DEFAULT_STREAK_REWARD_PERCENT);
    expect(parseStreakRewardPercent("  ")).toBe(DEFAULT_STREAK_REWARD_PERCENT);
  });

  it("0–100（可小数）原样使用", () => {
    expect(parseStreakRewardPercent("0")).toBe(0);
    expect(parseStreakRewardPercent("25.5")).toBe(25.5);
    expect(parseStreakRewardPercent("100")).toBe(100);
  });

  it("非法值回退 30", () => {
    expect(parseStreakRewardPercent("abc")).toBe(DEFAULT_STREAK_REWARD_PERCENT);
    expect(parseStreakRewardPercent("-1")).toBe(DEFAULT_STREAK_REWARD_PERCENT);
    expect(parseStreakRewardPercent("101")).toBe(DEFAULT_STREAK_REWARD_PERCENT);
  });
});

describe("连续打卡与奖励金额", () => {
  it("只数到 date 为止的连续 run 日，断签后从断点重算", () => {
    const db = setupRewardDb();
    addRun(db, "2026-12-01", 10);
    addRun(db, "2026-12-02", 10);
    addRun(db, "2026-12-04", 10);
    addRun(db, "2026-12-05", 10);
    addRun(db, "2026-12-06", 10);

    expect(consecutiveRunDaysEndingOn(db, "acct-a", "2026-12-06")).toBe(3);
    expect(consecutiveRunDaysEndingOn(db, "acct-a", "2026-12-02")).toBe(2);
    expect(consecutiveRunDaysEndingOn(db, "acct-b", "2026-12-06")).toBe(0);
  });

  it("第 5 天按 D-4～D 的 run 星合计 × 比例生成待领奖励", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-05", 5, 10);

    const reward = createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-05",
      percent: 30,
    });
    expect(reward).toMatchObject({
      achievedOn: "2026-12-05",
      streakDays: 5,
      baseStars: 50,
      stars: 15,
    });
    expect(pendingStreakRewards(db, "acct-a")).toEqual([reward]);
  });

  it("同一天只生成一次；第 6 天不是里程碑", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-05", 5, 10);
    createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-05",
      percent: 30,
    });
    expect(
      createStreakRewardIfEligible(db, {
        accountId: "acct-a",
        achievedOn: "2026-12-05",
        percent: 30,
      })
    ).toBeNull();

    addRun(db, "2026-12-06", 10);
    expect(
      createStreakRewardIfEligible(db, {
        accountId: "acct-a",
        achievedOn: "2026-12-06",
        percent: 30,
      })
    ).toBeNull();
    expect(rewardRows(db)).toHaveLength(1);
  });

  it("第 10 天再发一次，基数是第 6～10 天", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-10", 10, 10);
    const reward = createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-10",
      percent: 30,
    });
    expect(reward).toMatchObject({ streakDays: 10, baseStars: 50, stars: 15 });
  });

  it("断签后重新连到 5 天，按新的达成日再发", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-05", 5, 10);
    expect(
      createStreakRewardIfEligible(db, {
        accountId: "acct-a",
        achievedOn: "2026-12-05",
        percent: 30,
      })
    ).not.toBeNull();

    addConsecutiveRuns(db, "2026-12-12", 5, 10);
    const again = createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-12",
      percent: 30,
    });
    expect(again).toMatchObject({ streakDays: 5, stars: 15 });
    expect(rewardRows(db).map((row) => row.achieved_on)).toEqual([
      "2026-12-05",
      "2026-12-12",
    ]);
  });

  it("比例可覆盖；生成后金额冻结，补读不回调", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-05", 5, 10);
    const reward = createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-05",
      percent: 50,
    });
    expect(reward).toMatchObject({ stars: 25, percent: 50 });

    db.prepare(
      "UPDATE star_ledger SET stars = 100 WHERE account_id = 'acct-a' AND occurred_on = '2026-12-05'"
    ).run();
    expect(rewardRows(db)[0].stars).toBe(25);
    expect(pendingStreakRewards(db, "acct-a")[0].stars).toBe(25);
  });

  it("比例来自 STREAK_REWARD_PERCENT，并冻结在生成时", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-05", 5, 10);
    const original = process.env.STREAK_REWARD_PERCENT;
    try {
      process.env.STREAK_REWARD_PERCENT = "40";
      const reward = createStreakRewardIfEligible(db, {
        accountId: "acct-a",
        achievedOn: "2026-12-05",
      });
      expect(reward).toMatchObject({ stars: 20, percent: 40 });

      // 管理员之后改比例，不影响已生成奖励的金额与文案
      process.env.STREAK_REWARD_PERCENT = "90";
      expect(streakRewardPercent()).toBe(90);
      expect(pendingStreakRewards(db, "acct-a")[0]).toMatchObject({
        stars: 20,
        percent: 40,
      });
    } finally {
      if (original === undefined) delete process.env.STREAK_REWARD_PERCENT;
      else process.env.STREAK_REWARD_PERCENT = original;
    }
  });

  it("0 星里程碑写 settled，不展示也不发奖", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-05", 5, 0);

    expect(
      createStreakRewardIfEligible(db, {
        accountId: "acct-a",
        achievedOn: "2026-12-05",
        percent: 30,
      })
    ).toBeNull();
    expect(rewardRows(db)[0]).toMatchObject({
      achieved_on: "2026-12-05",
      base_stars: 0,
      stars: 0,
      status: "settled",
    });
    expect(pendingStreakRewards(db, "acct-a")).toEqual([]);
    expect(rewardedDaysInRange(db, "acct-a", "2026-12-01", "2026-12-31").size).toBe(0);
  });

  it("runStarsBetween 只算 run，不含 baseline / reward", () => {
    const db = setupRewardDb();
    addRun(db, "2026-12-05", 10);
    db.prepare(
      `INSERT INTO star_ledger
         (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
       VALUES ('acct-a', 'baseline', 'u1', NULL, 99, 99, 0, '2026-12-05', NULL)`
    ).run();
    db.prepare(
      `INSERT INTO star_ledger
         (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
       VALUES ('acct-a', 'reward', 'streak-reward', NULL, 99, 99, 0, '2026-12-05', NULL)`
    ).run();
    expect(runStarsBetween(db, "acct-a", "2026-12-01", "2026-12-05")).toBe(10);
  });
});

describe("领取", () => {
  it("一次领取全部 pending，按领取日写 reward 账本；重复领取幂等", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-10", 10, 10);
    createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-05",
      percent: 30,
    });
    createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-10",
      percent: 30,
    });

    const now = new Date("2026-12-15T12:00:00Z");
    expect(claimPendingStreakRewards(db, "acct-a", now)).toEqual({
      claimedCount: 2,
      claimedStars: 30,
    });
    expect(claimPendingStreakRewards(db, "acct-a", now)).toEqual({
      claimedCount: 0,
      claimedStars: 0,
    });

    expect(pendingStreakRewards(db, "acct-a")).toEqual([]);
    const rewards = db
      .prepare(
        "SELECT kind, stars, occurred_on FROM star_ledger WHERE account_id = 'acct-a' AND kind = 'reward' ORDER BY id"
      )
      .all() as Array<{ kind: string; stars: number; occurred_on: string }>;
    expect(rewards).toEqual([
      { kind: "reward", stars: 15, occurred_on: "2026-12-15" },
      { kind: "reward", stars: 15, occurred_on: "2026-12-15" },
    ]);
    expect(claimedRewardStarsBetween(db, "acct-a", "2026-12-01", "2026-12-31")).toBe(30);
    // 奖励不改变连续打卡：12-10 的连续天数仍是 10
    expect(consecutiveRunDaysEndingOn(db, "acct-a", "2026-12-10")).toBe(10);
  });

  it("他人的待领奖励不会被本人领取", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-05", 5, 10, "acct-a");
    addConsecutiveRuns(db, "2026-12-05", 5, 10, "acct-b");
    createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-05",
      percent: 30,
    });
    createStreakRewardIfEligible(db, {
      accountId: "acct-b",
      achievedOn: "2026-12-05",
      percent: 30,
    });

    expect(
      claimPendingStreakRewards(db, "acct-a", new Date("2026-12-06T12:00:00Z"))
    ).toEqual({ claimedCount: 1, claimedStars: 15 });
    expect(pendingStreakRewards(db, "acct-b")).toHaveLength(1);
  });
});

describe("日历记号", () => {
  it("pending 与 claimed 的日子都标记，settled 不标记", () => {
    const db = setupRewardDb();
    addConsecutiveRuns(db, "2026-12-05", 5, 10);
    addConsecutiveRuns(db, "2026-12-15", 10, 0);
    createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-05",
      percent: 30,
    });
    createStreakRewardIfEligible(db, {
      accountId: "acct-a",
      achievedOn: "2026-12-15",
      percent: 30,
    });

    const days = rewardedDaysInRange(db, "acct-a", "2026-12-01", "2026-12-31");
    expect([...days]).toEqual(["2026-12-05"]);
    claimPendingStreakRewards(db, "acct-a", new Date("2026-12-16T12:00:00Z"));
    expect([...rewardedDaysInRange(db, "acct-a", "2026-12-01", "2026-12-31")]).toEqual([
      "2026-12-05",
    ]);
  });
});
