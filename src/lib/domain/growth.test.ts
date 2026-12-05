import { describe, expect, it } from "vitest";
import { setupDb } from "@/lib/testing/auth-test-utils";
import { growthSnapshot } from "./growth";

// star_ledger.account_id has a real FK to accounts; better-sqlite3 enforces it.
function setupGrowthDb() {
  const db = setupDb("ra-growth");
  const insert = db.prepare(
    "INSERT INTO accounts (id, email, password_hash) VALUES (?, ?, 'x')"
  );
  insert.run("acct-a", "acct-a@test.com");
  insert.run("acct-b", "acct-b@test.com");
  return db;
}

function ledger(
  db: ReturnType<typeof setupDb>,
  input: {
    accountId?: string;
    kind?: "baseline" | "run" | "reward";
    unitId?: string;
    runId?: string | null;
    stars: number;
    occurredOn: string;
    weekStart?: string | null;
    createdAt?: string;
  }
): void {
  db.prepare(
    `INSERT INTO star_ledger
       (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
  ).run(
    input.accountId ?? "acct-a",
    input.kind ?? "run",
    input.unitId ?? "u1",
    input.runId ??
      (input.kind === "baseline" || input.kind === "reward"
        ? null
        : `run-${input.occurredOn}-${input.stars}`),
    input.stars,
    input.stars,
    input.occurredOn,
    input.weekStart ?? null,
    input.createdAt ?? "2026-11-05 01:00:00"
  );
}

function streakReward(
  db: ReturnType<typeof setupDb>,
  input: {
    accountId?: string;
    achievedOn: string;
    streakDays?: number;
    baseStars?: number;
    stars?: number;
    status?: "pending" | "claimed" | "settled";
  }
): void {
  db.prepare(
    `INSERT INTO streak_rewards
       (account_id, achieved_on, streak_days, base_stars, stars, status)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    input.accountId ?? "acct-a",
    input.achievedOn,
    input.streakDays ?? 5,
    input.baseStars ?? 50,
    input.stars ?? 15,
    input.status ?? "pending"
  );
}

function attemptOn(
  db: ReturnType<typeof setupDb>,
  date: string,
  owner = "acct-a"
): void {
  db.prepare(
    `INSERT INTO practice_attempts (unit_id, sentence_index, score, stars, owner, run_id, created_at)
     VALUES ('u1', 0, 80, 2, ?, 'partial-run', ?)`
  ).run(owner, `${date} 01:00:00`);
}

describe("growthSnapshot", () => {
  it("总星、当月星、打卡日、未完成日和余额", () => {
    const db = setupGrowthDb();
    ledger(db, {
      kind: "baseline",
      stars: 95,
      occurredOn: "2026-11-01",
      // Backfill happened on the 1st so the 2026-11-03 partial day is after launch.
      createdAt: "2026-11-01 01:00:00",
    });
    ledger(db, {
      stars: 30,
      occurredOn: "2026-11-04",
      weekStart: "2026-11-02",
      createdAt: "2026-11-04 01:00:00",
    });
    ledger(db, {
      stars: 44,
      occurredOn: "2026-11-05",
      weekStart: "2026-11-02",
      createdAt: "2026-11-05 01:00:00",
    });
    attemptOn(db, "2026-11-03");

    const snapshot = growthSnapshot(
      db,
      "acct-a",
      "2026-11",
      new Date("2026-11-05T12:00:00Z")
    );

    expect(snapshot.totalStars).toBe(169);
    expect(snapshot.monthStars).toBe(74);
    expect(snapshot.launchMonth).toBe("2026-11");
    expect(snapshot.preLaunch).toBe(false);
    expect(snapshot.streakDays).toBe(2);
    expect(snapshot.days.find((d) => d.date === "2026-11-04")).toEqual({
      date: "2026-11-04",
      stars: 30,
      checkedIn: true,
      partial: false,
      rewarded: false,
    });
    expect(snapshot.days.find((d) => d.date === "2026-11-03")).toEqual({
      date: "2026-11-03",
      stars: 0,
      checkedIn: false,
      partial: true,
      rewarded: false,
    });
    expect(snapshot.balances).toEqual([
      { date: "2026-11-01", balance: 95 },
      { date: "2026-11-02", balance: 95 },
      { date: "2026-11-03", balance: 95 },
      { date: "2026-11-04", balance: 125 },
      { date: "2026-11-05", balance: 169 },
    ]);
  });

  it("上线前月份：日历为空、无余额、monthStars=0", () => {
    const db = setupGrowthDb();
    ledger(db, {
      kind: "baseline",
      stars: 95,
      occurredOn: "2026-11-01",
      createdAt: "2026-11-05 01:00:00",
    });
    const snapshot = growthSnapshot(
      db,
      "acct-a",
      "2026-10",
      new Date("2026-11-05T12:00:00Z")
    );
    expect(snapshot.preLaunch).toBe(true);
    expect(snapshot.monthStars).toBe(0);
    expect(snapshot.balances).toEqual([]);
    expect(snapshot.days.every((d) => !d.checkedIn && !d.partial)).toBe(true);
    expect(snapshot.totalStars).toBe(95);
  });

  it("过去月份画满整月；当月只到今天", () => {
    const db = setupGrowthDb();
    ledger(db, {
      kind: "baseline",
      stars: 95,
      occurredOn: "2026-10-01",
      createdAt: "2026-10-05 01:00:00",
    });
    const past = growthSnapshot(
      db,
      "acct-a",
      "2026-10",
      new Date("2026-11-05T12:00:00Z")
    );
    expect(past.balances).toHaveLength(31);
    const current = growthSnapshot(
      db,
      "acct-a",
      "2026-11",
      new Date("2026-11-05T12:00:00Z")
    );
    expect(current.balances).toHaveLength(5);
  });

  it("今天没打卡但昨天打卡：连续天数从昨天算", () => {
    const db = setupGrowthDb();
    ledger(db, {
      stars: 10,
      occurredOn: "2026-11-03",
      weekStart: "2026-11-02",
      createdAt: "2026-11-03 01:00:00",
    });
    ledger(db, {
      stars: 10,
      occurredOn: "2026-11-04",
      weekStart: "2026-11-02",
      createdAt: "2026-11-04 01:00:00",
    });
    const snapshot = growthSnapshot(
      db,
      "acct-a",
      "2026-11",
      new Date("2026-11-05T12:00:00Z")
    );
    expect(snapshot.streakDays).toBe(2);
  });

  it("没有账本时按当月、0 星处理", () => {
    const db = setupGrowthDb();
    const snapshot = growthSnapshot(
      db,
      "acct-a",
      "2026-11",
      new Date("2026-11-05T12:00:00Z")
    );
    expect(snapshot.totalStars).toBe(0);
    expect(snapshot.launchMonth).toBe("2026-11");
    expect(snapshot.preLaunch).toBe(false);
    expect(snapshot.balances).toHaveLength(5);
  });

  it("上线前的练习不显示未完成点，上线当天及以后才显示", () => {
    const db = setupGrowthDb();
    ledger(db, {
      kind: "baseline",
      stars: 95,
      occurredOn: "2026-11-01",
      createdAt: "2026-11-05 01:00:00",
    });
    attemptOn(db, "2026-11-03");
    attemptOn(db, "2026-11-05");

    const snapshot = growthSnapshot(
      db,
      "acct-a",
      "2026-11",
      new Date("2026-11-05T12:00:00Z")
    );
    expect(snapshot.days.find((d) => d.date === "2026-11-03")).toMatchObject({
      partial: false,
    });
    expect(snapshot.days.find((d) => d.date === "2026-11-05")).toMatchObject({
      partial: true,
    });
  });

  it("attempt 的 UTC 时间按北京日归属", () => {
    const db = setupGrowthDb();
    ledger(db, {
      kind: "baseline",
      stars: 95,
      occurredOn: "2026-11-01",
      createdAt: "2026-11-01 01:00:00",
    });
    db.prepare(
      `INSERT INTO practice_attempts
         (unit_id, sentence_index, score, stars, owner, run_id, created_at)
       VALUES ('u1', 0, 80, 2, 'acct-a', 'partial-run', '2026-11-03 16:30:00')`
    ).run();

    const snapshot = growthSnapshot(
      db,
      "acct-a",
      "2026-11",
      new Date("2026-11-04T12:00:00Z")
    );
    expect(snapshot.days.find((d) => d.date === "2026-11-03")).toMatchObject({
      partial: false,
    });
    expect(snapshot.days.find((d) => d.date === "2026-11-04")).toMatchObject({
      partial: true,
    });
  });

  it("账号隔离：他人的账本和练习不影响本人", () => {
    const db = setupGrowthDb();
    ledger(db, {
      stars: 10,
      occurredOn: "2026-11-04",
      weekStart: "2026-11-02",
      createdAt: "2026-11-04 01:00:00",
    });
    ledger(db, {
      accountId: "acct-b",
      stars: 99,
      occurredOn: "2026-11-04",
      weekStart: "2026-11-02",
      createdAt: "2026-11-04 02:00:00",
    });
    attemptOn(db, "2026-11-03", "acct-b");

    const snapshot = growthSnapshot(
      db,
      "acct-a",
      "2026-11",
      new Date("2026-11-05T12:00:00Z")
    );
    expect(snapshot.totalStars).toBe(10);
    expect(snapshot.days.find((d) => d.date === "2026-11-04")?.stars).toBe(10);
    expect(snapshot.days.find((d) => d.date === "2026-11-03")?.partial).toBe(false);
  });

  it("连击奖励：计入本月获得与余额，但不点亮打卡、不影响连续天数", () => {
    const db = setupGrowthDb();
    ledger(db, {
      kind: "baseline",
      stars: 10,
      occurredOn: "2026-11-01",
      createdAt: "2026-11-01 01:00:00",
    });
    for (const date of [
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
    ]) {
      ledger(db, {
        stars: 10,
        occurredOn: date,
        weekStart: "2026-11-02",
        createdAt: `${date} 01:00:00`,
      });
    }
    // 11-06 达成第 5 天，11-07 领取：奖励账本按领取日入账
    streakReward(db, { achievedOn: "2026-11-06", status: "claimed" });
    ledger(db, {
      kind: "reward",
      unitId: "streak-reward",
      stars: 15,
      occurredOn: "2026-11-07",
      createdAt: "2026-11-07 01:00:00",
    });
    // 11-07 再达成一条待领取的奖励；11-04 的 0 星里程碑已结算不标记
    streakReward(db, {
      achievedOn: "2026-11-07",
      status: "pending",
      streakDays: 10,
      baseStars: 30,
      stars: 9,
    });
    streakReward(db, {
      achievedOn: "2026-11-04",
      status: "settled",
      baseStars: 0,
      stars: 0,
    });

    const snapshot = growthSnapshot(
      db,
      "acct-a",
      "2026-11",
      new Date("2026-11-07T12:00:00Z")
    );
    expect(snapshot.totalStars).toBe(75); // baseline 10 + run 50 + reward 15
    expect(snapshot.monthStars).toBe(65); // 本月 run 50 + 已领取奖励 15；待领不算
    expect(snapshot.streakDays).toBe(5); // 今天 11-07 无 run，昨天 11-06 有
    expect(snapshot.pendingRewards).toEqual([
      {
        id: expect.any(Number),
        achievedOn: "2026-11-07",
        streakDays: 10,
        baseStars: 30,
        stars: 9,
        percent: 30,
      },
    ]);
    expect(snapshot.days.find((d) => d.date === "2026-11-06")).toMatchObject({
      stars: 10,
      checkedIn: true,
      rewarded: true,
    });
    expect(snapshot.days.find((d) => d.date === "2026-11-07")).toMatchObject({
      stars: 0,
      checkedIn: false,
      rewarded: true,
    });
    expect(snapshot.days.find((d) => d.date === "2026-11-04")?.rewarded).toBe(false);
    expect(snapshot.balances[snapshot.balances.length - 1]).toEqual({
      date: "2026-11-07",
      balance: 75,
    });
  });
});
