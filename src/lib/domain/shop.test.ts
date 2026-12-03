import { describe, expect, it } from "vitest";
import { setupDb } from "@/lib/testing/auth-test-utils";
import { totalStars } from "./star-ledger";
import { growthSnapshot } from "./growth";
import {
  MAX_PAGE_SIZE,
  MAX_PRIZE_PHOTOS,
  ShopError,
  addPhoto,
  availableStars,
  createPrize,
  deletePhoto,
  deletePrize,
  listAdminPrizes,
  listAllRedemptions,
  listMyRedemptions,
  listShopPrizes,
  reorderPhotos,
  redeem,
  setEnabled,
  updatePrize,
  type ShopErrorCode,
} from "./shop";

// 全部走真实临时 SQLite（setupDb 的 mkdtemp + DB_PATH 模式），不 mock 任何数据访问。
function setupShopDb() {
  const db = setupDb("ra-shop");
  const insert = db.prepare(
    "INSERT INTO accounts (id, email, password_hash) VALUES (?, ?, 'x')"
  );
  insert.run("acct-a", "acct-a@test.com");
  insert.run("acct-b", "acct-b@test.com");
  return db;
}

type Db = ReturnType<typeof setupDb>;

/** 给账号入账星星（star_ledger 只增，兑换绝不能写它） */
function awardStars(db: Db, accountId: string, stars: number, tag: string): void {
  db.prepare(
    `INSERT INTO star_ledger
       (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
     VALUES (?, 'run', 'u1', ?, ?, ?, 0, '2026-12-01', '2026-11-30')`
  ).run(accountId, `run-${tag}-${stars}`, stars, stars);
}

function seedPrize(
  db: Db,
  input: {
    id: string;
    name?: string;
    starCost?: number;
    stock?: number;
    enabled?: boolean;
    createdAt?: string;
  }
): void {
  db.prepare(
    `INSERT INTO prizes (id, name, star_cost, stock, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.name ?? `奖品-${input.id}`,
    input.starCost ?? 10,
    input.stock ?? 5,
    input.enabled === false ? 0 : 1,
    input.createdAt ?? "2026-12-01 10:00:00",
    input.createdAt ?? "2026-12-01 10:00:00"
  );
}

function seedPhoto(
  db: Db,
  prizeId: string,
  photoId: string,
  sort: number,
  path = `shop/${prizeId}/${photoId}.jpg`
): void {
  db.prepare(
    "INSERT INTO prize_photos (id, prize_id, path, sort) VALUES (?, ?, ?, ?)"
  ).run(photoId, prizeId, path, sort);
}

function seedRedemption(
  db: Db,
  input: {
    id: string;
    accountId?: string;
    prizeId?: string;
    prizeName?: string;
    stars?: number;
    createdAt: string;
  }
): void {
  db.prepare(
    `INSERT INTO star_redemptions
       (id, account_id, prize_id, prize_name, stars, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.accountId ?? "acct-a",
    input.prizeId ?? "prize-1",
    input.prizeName ?? "橡皮",
    input.stars ?? 10,
    input.createdAt
  );
}

function redemptionCount(db: Db, prizeId = "prize-1"): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM star_redemptions WHERE prize_id = ?")
      .get(prizeId) as { n: number }
  ).n;
}

function stockOf(db: Db, prizeId: string): number {
  return (
    db.prepare("SELECT stock FROM prizes WHERE id = ?").get(prizeId) as {
      stock: number;
    }
  ).stock;
}

function ledgerRowCount(db: Db, accountId: string): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM star_ledger WHERE account_id = ?")
      .get(accountId) as { n: number }
  ).n;
}

function expectShopError(fn: () => unknown, code: ShopErrorCode): ShopError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ShopError);
    const shopErr = err as ShopError;
    expect(shopErr.code).toBe(code);
    return shopErr;
  }
  throw new Error(`expected ShopError(${code}) but nothing was thrown`);
}

describe("availableStars", () => {
  it("无账本无兑换时为 0（COALESCE 兜底，不返回 null）", () => {
    const db = setupShopDb();
    expect(availableStars(db, "acct-a")).toBe(0);
  });

  it("只有账本时等于账本累计", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 30, "a1");
    awardStars(db, "acct-a", 20, "a2");
    expect(availableStars(db, "acct-a")).toBe(50);
  });

  it("多笔兑换后 = 账本累计 − 兑换合计，零兑换时减 0", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "prize-1", starCost: 30, stock: 10 });
    seedRedemption(db, { id: "r1", stars: 30, createdAt: "2026-12-02 10:00:00" });
    expect(availableStars(db, "acct-a")).toBe(70);
    seedRedemption(db, {
      id: "r2",
      stars: 25,
      prizeName: "贴纸",
      createdAt: "2026-12-03 10:00:00",
    });
    expect(availableStars(db, "acct-a")).toBe(45);
  });

  it("按账号隔离：他人兑换不影响本人可用星星", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 50, "a1");
    awardStars(db, "acct-b", 80, "b1");
    seedPrize(db, { id: "prize-1", stock: 10 });
    seedRedemption(db, {
      id: "r1",
      accountId: "acct-b",
      stars: 10,
      createdAt: "2026-12-02 10:00:00",
    });
    expect(availableStars(db, "acct-a")).toBe(50);
    expect(availableStars(db, "acct-b")).toBe(70);
  });
});

describe("redeem 成功路径", () => {
  it("扣库存 1、写快照流水，返回消耗/剩余/记录", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "prize-1", name: "橡皮", starCost: 30, stock: 3 });

    const result = redeem(db, "acct-a", "prize-1");

    expect(result.starsSpent).toBe(30);
    expect(result.remainingStars).toBe(70);
    expect(availableStars(db, "acct-a")).toBe(70);
    expect(stockOf(db, "prize-1")).toBe(2);
    expect(result.redemption).toMatchObject({
      accountId: "acct-a",
      prizeId: "prize-1",
      prizeName: "橡皮",
      stars: 30,
    });
    expect(result.redemption.id).toMatch(/^[0-9a-f-]{36}$/);
    const row = db
      .prepare("SELECT prize_name, stars FROM star_redemptions WHERE id = ?")
      .get(result.redemption.id) as { prize_name: string; stars: number };
    expect(row).toEqual({ prize_name: "橡皮", stars: 30 });
  });

  it("兑换绝不写 star_ledger：账本行数与累计星原样", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "prize-1", stock: 5 });
    const beforeCount = ledgerRowCount(db, "acct-a");
    const beforeTotal = totalStars(db, "acct-a");

    redeem(db, "acct-a", "prize-1");
    redeem(db, "acct-a", "prize-1");

    expect(ledgerRowCount(db, "acct-a")).toBe(beforeCount);
    expect(totalStars(db, "acct-a")).toBe(beforeTotal);
  });

  it("快照独立：兑换后奖品改名/调价，历史记录保留旧名旧星", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "prize-1", name: "旧名橡皮", starCost: 10, stock: 5 });
    const first = redeem(db, "acct-a", "prize-1");

    updatePrize(db, "prize-1", { name: "新名钢笔", starCost: 40 });
    const second = redeem(db, "acct-a", "prize-1");

    const rows = db
      .prepare("SELECT prize_name, stars FROM star_redemptions ORDER BY rowid")
      .all() as Array<{ prize_name: string; stars: number }>;
    expect(rows[0]).toEqual({ prize_name: "旧名橡皮", stars: 10 });
    expect(rows[1]).toEqual({ prize_name: "新名钢笔", stars: 40 });
    expect(first.redemption.prizeName).toBe("旧名橡皮");
    expect(second.redemption.prizeName).toBe("新名钢笔");
  });

  it("两个账号抢最后一件：先到者成功，后到者 out_of_stock 且其星星与库存均不变", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 50, "a1");
    awardStars(db, "acct-b", 50, "b1");
    seedPrize(db, { id: "prize-1", starCost: 10, stock: 1 });

    const first = redeem(db, "acct-a", "prize-1");
    expect(first.remainingStars).toBe(40);
    expect(stockOf(db, "prize-1")).toBe(0);

    expectShopError(() => redeem(db, "acct-b", "prize-1"), "out_of_stock");
    // 后到者整体回滚：没写流水、星星没扣、库存没有变负
    expect(redemptionCount(db)).toBe(1);
    expect(availableStars(db, "acct-b")).toBe(50);
    expect(stockOf(db, "prize-1")).toBe(0);
  });

  it("条件 UPDATE 的 changes 断言：有库存 changes=1，售罄/下架 changes=0", () => {
    const db = setupShopDb();
    seedPrize(db, { id: "prize-1", stock: 1 });
    const conditionalUpdate = db.prepare(
      `UPDATE prizes SET stock = stock - 1, updated_at = datetime('now')
       WHERE id = ? AND stock > 0 AND enabled = 1`
    );
    expect(conditionalUpdate.run("prize-1").changes).toBe(1);
    expect(stockOf(db, "prize-1")).toBe(0);
    // 售罄后同语句抢不到行——这就是事务内抛 out_of_stock 的依据
    expect(conditionalUpdate.run("prize-1").changes).toBe(0);

    seedPrize(db, { id: "prize-2", stock: 2, enabled: false });
    expect(conditionalUpdate.run("prize-2").changes).toBe(0);
    expect(stockOf(db, "prize-2")).toBe(2);
  });
});

describe("redeem 失败回滚", () => {
  it("星星不足：insufficient_stars，库存/流水/可用星星/账本全部不变", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 9, "a1");
    seedPrize(db, { id: "prize-1", starCost: 10, stock: 3 });
    const before = {
      stock: stockOf(db, "prize-1"),
      redemptions: redemptionCount(db),
      available: availableStars(db, "acct-a"),
      ledgerRows: ledgerRowCount(db, "acct-a"),
    };

    expectShopError(() => redeem(db, "acct-a", "prize-1"), "insufficient_stars");

    expect(stockOf(db, "prize-1")).toBe(before.stock);
    expect(redemptionCount(db)).toBe(before.redemptions);
    expect(availableStars(db, "acct-a")).toBe(before.available);
    expect(ledgerRowCount(db, "acct-a")).toBe(before.ledgerRows);
  });

  it("售罄：out_of_stock，无任何写入且星星不变", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "prize-1", stock: 0 });

    expectShopError(() => redeem(db, "acct-a", "prize-1"), "out_of_stock");
    expect(redemptionCount(db)).toBe(0);
    expect(availableStars(db, "acct-a")).toBe(100);
    expect(stockOf(db, "prize-1")).toBe(0);
  });

  it("下架奖品：prize_not_found，库存与流水不变", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "prize-1", stock: 3, enabled: false });

    expectShopError(() => redeem(db, "acct-a", "prize-1"), "prize_not_found");
    expect(redemptionCount(db)).toBe(0);
    expect(stockOf(db, "prize-1")).toBe(3);
  });

  it("不存在的奖品：prize_not_found", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    expectShopError(() => redeem(db, "acct-a", "ghost"), "prize_not_found");
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM star_redemptions").get() as {
        n: number;
      }).n
    ).toBe(0);
  });

  it("事务内写流水失败时整体回滚：触发器注入 INSERT 失败，库存与流水均无半写", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "prize-1", stock: 2 });
    // 真实库级失败（不用 mock）：让兑换流水的 INSERT 在条件 UPDATE 之后必失败
    db.exec(`
      CREATE TRIGGER fail_redemption_insert
      BEFORE INSERT ON star_redemptions
      BEGIN SELECT RAISE(ABORT, 'injected insert failure'); END;
    `);

    expect(() => redeem(db, "acct-a", "prize-1")).toThrow(
      /injected insert failure/
    );
    // 事务整体回滚：条件 UPDATE 扣掉的库存恢复，没有半条流水，星星未消耗
    expect(stockOf(db, "prize-1")).toBe(2);
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM star_redemptions").get() as {
        n: number;
      }).n
    ).toBe(0);
    expect(availableStars(db, "acct-a")).toBe(100);
  });
});

describe("兑换不改变成长口径", () => {
  it("兑换前后 growthSnapshot 的 totalStars 与余额曲线逐日一致", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 30, "a1");
    db.prepare(
      `INSERT INTO star_ledger
         (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start, created_at)
       VALUES ('acct-a', 'run', 'u2', 'run-dec2', 20, 20, 0, '2026-12-02', '2026-11-30', '2026-12-02 01:00:00')`
    ).run();
    seedPrize(db, { id: "prize-1", starCost: 25, stock: 5 });
    const now = new Date("2026-12-03T12:00:00Z");
    const before = growthSnapshot(db, "acct-a", "2026-12", now);

    redeem(db, "acct-a", "prize-1");
    const after = growthSnapshot(db, "acct-a", "2026-12", now);

    expect(after.totalStars).toBe(before.totalStars);
    expect(after.totalStars).toBe(50);
    expect(after.balances).toEqual(before.balances);
    expect(after.monthStars).toBe(before.monthStars);
    expect(after.streakDays).toBe(before.streakDays);
    // 可用星星是另一个口径：账本 50 − 兑换 25
    expect(availableStars(db, "acct-a")).toBe(25);
  });
});

describe("listShopPrizes", () => {
  it("仅上架奖品，照片按 sort 组装，售罄带 soldOut 且照常返回", () => {
    const db = setupShopDb();
    seedPrize(db, { id: "p1", name: "在售", stock: 2, createdAt: "2026-12-01 10:00:00" });
    seedPrize(db, { id: "p2", name: "售罄品", stock: 0, createdAt: "2026-12-02 10:00:00" });
    seedPrize(db, { id: "p3", name: "下架品", stock: 4, enabled: false });
    // 故意乱序插入，验证按 sort 输出、sort 最小者为首图
    seedPhoto(db, "p1", "ph-2", 1, "shop/p1/two.jpg");
    seedPhoto(db, "p1", "ph-1", 0, "shop/p1/one.jpg");

    const result = listShopPrizes(db, { page: 1, pageSize: 10 });

    expect(result.total).toBe(2);
    expect(result.items.map((p) => p.id)).toEqual(["p2", "p1"]);
    const onSale = result.items.find((p) => p.id === "p1")!;
    expect(onSale.soldOut).toBe(false);
    expect(onSale.photos.map((ph) => ph.id)).toEqual(["ph-1", "ph-2"]);
    expect(onSale.photos[0].path).toBe("shop/p1/one.jpg");
    const soldOut = result.items.find((p) => p.id === "p2")!;
    expect(soldOut.soldOut).toBe(true);
    expect(result.items.every((p) => p.enabled)).toBe(true);
  });

  it("分页：只对 enabled=1 计数，页内数据正确", () => {
    const db = setupShopDb();
    for (let i = 0; i < 5; i += 1) {
      seedPrize(db, { id: `p${i}`, createdAt: `2026-12-0${i + 1} 10:00:00` });
    }
    seedPrize(db, { id: "p-off", enabled: false });
    const page1 = listShopPrizes(db, { page: 1, pageSize: 2 });
    expect(page1).toMatchObject({ total: 5, page: 1, pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    const page3 = listShopPrizes(db, { page: 3, pageSize: 2 });
    expect(page3.items).toHaveLength(1);
    expect(page3.total).toBe(5);
  });
});

describe("listAdminPrizes", () => {
  it("含下架奖品，redeemCount 实时统计并随兑换增长", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "p1", stock: 5, createdAt: "2026-12-02 10:00:00" });
    seedPrize(db, { id: "p2", stock: 1, enabled: false, createdAt: "2026-12-01 10:00:00" });
    seedPhoto(db, "p1", "ph-1", 0);

    const before = listAdminPrizes(db, { page: 1, pageSize: 10 });
    expect(before.total).toBe(2);
    expect(before.items.map((p) => p.id)).toEqual(["p1", "p2"]);
    const p1 = before.items.find((p) => p.id === "p1")!;
    expect(p1.redeemCount).toBe(0);
    expect(p1.photos).toHaveLength(1);
    const p2 = before.items.find((p) => p.id === "p2")!;
    expect(p2.enabled).toBe(false);
    expect(p2.redeemCount).toBe(0);

    redeem(db, "acct-a", "p1");
    redeem(db, "acct-a", "p1");
    const after = listAdminPrizes(db, { page: 1, pageSize: 10 });
    expect(after.items.find((p) => p.id === "p1")!.redeemCount).toBe(2);
  });
});

describe("listMyRedemptions", () => {
  it("只返回本人记录、新到旧、独立分页", () => {
    const db = setupShopDb();
    for (const day of [1, 2, 3, 4, 5, 6]) {
      seedRedemption(db, {
        id: `ra-${day}`,
        accountId: "acct-a",
        prizeName: `奖品${day}`,
        createdAt: `2026-12-0${day} 10:00:00`,
      });
    }
    seedRedemption(db, {
      id: "rb-1",
      accountId: "acct-b",
      createdAt: "2026-12-09 10:00:00",
    });

    const page1 = listMyRedemptions(db, "acct-a", { page: 1, pageSize: 5 });
    expect(page1.total).toBe(6);
    expect(page1.items.map((r) => r.id)).toEqual([
      "ra-6",
      "ra-5",
      "ra-4",
      "ra-3",
      "ra-2",
    ]);
    expect(page1.items.every((r) => r.accountId === "acct-a")).toBe(true);
    const page2 = listMyRedemptions(db, "acct-a", { page: 2, pageSize: 5 });
    expect(page2.items.map((r) => r.id)).toEqual(["ra-1"]);
    // 他人账号看不到这些记录
    expect(listMyRedemptions(db, "acct-b", { page: 1, pageSize: 5 }).total).toBe(1);
  });
});

describe("listAllRedemptions", () => {
  it("join accounts 带 email，跨账号新到旧分页", () => {
    const db = setupShopDb();
    seedRedemption(db, {
      id: "r1",
      accountId: "acct-a",
      createdAt: "2026-12-01 10:00:00",
    });
    seedRedemption(db, {
      id: "r2",
      accountId: "acct-b",
      prizeName: "贴纸",
      stars: 20,
      createdAt: "2026-12-03 10:00:00",
    });
    seedRedemption(db, {
      id: "r3",
      accountId: "acct-a",
      createdAt: "2026-12-05 10:00:00",
    });

    const page1 = listAllRedemptions(db, { page: 1, pageSize: 2 });
    expect(page1.total).toBe(3);
    expect(page1.items.map((r) => r.id)).toEqual(["r3", "r2"]);
    expect(page1.items[0]).toMatchObject({
      accountId: "acct-a",
      accountEmail: "acct-a@test.com",
    });
    expect(page1.items[1]).toMatchObject({
      accountId: "acct-b",
      accountEmail: "acct-b@test.com",
      prizeName: "贴纸",
      stars: 20,
    });
    const page2 = listAllRedemptions(db, { page: 2, pageSize: 2 });
    expect(page2.items.map((r) => r.id)).toEqual(["r1"]);
  });
});

describe("分页边界与封顶", () => {
  function seedMany(db: Db, count: number): void {
    for (let i = 0; i < count; i += 1) {
      seedPrize(db, {
        id: `p${String(i).padStart(2, "0")}`,
        createdAt: `2026-12-01 ${String(10 + i).padStart(2, "0")}:00:00`,
      });
    }
  }

  it("正好整页：total 整除 pageSize 时没有多余空页数据", () => {
    const db = setupShopDb();
    seedMany(db, 4);
    const result = listShopPrizes(db, { page: 2, pageSize: 2 });
    expect(result.items).toHaveLength(2);
    expect(result.total).toBe(4);
  });

  it("空库：第一页返回空 items 而非报错", () => {
    const db = setupShopDb();
    const result = listAdminPrizes(db, { page: 1, pageSize: 10 });
    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
  });

  it("page 越界（大于总页数）：空 items，回显请求页与 total", () => {
    const db = setupShopDb();
    seedMany(db, 3);
    const result = listShopPrizes(db, { page: 5, pageSize: 2 });
    expect(result.items).toEqual([]);
    expect(result).toMatchObject({ total: 3, page: 5, pageSize: 2 });
  });

  it("page<1、0、负数、小数一律按第 1 页处理", () => {
    const db = setupShopDb();
    seedMany(db, 3);
    const first = listShopPrizes(db, { page: 1, pageSize: 2 });
    for (const page of [0, -1, -5, 1.5]) {
      const result = listShopPrizes(db, {
        page: page as number,
        pageSize: 2,
      });
      expect(result.page).toBe(1);
      expect(result.items.map((p) => p.id)).toEqual(
        first.items.map((p) => p.id)
      );
    }
  });

  it("pageSize 封顶 50，非法值回落默认 10", () => {
    const db = setupShopDb();
    seedMany(db, 55);
    const capped = listShopPrizes(db, { page: 1, pageSize: 100 });
    expect(capped.pageSize).toBe(MAX_PAGE_SIZE);
    expect(capped.items).toHaveLength(50);

    for (const pageSize of [0, -3, 1.2]) {
      const fallback = listAdminPrizes(db, {
        page: 1,
        pageSize: pageSize as number,
      });
      expect(fallback.pageSize).toBe(10);
      expect(fallback.items).toHaveLength(10);
    }
  });
});

describe("奖品写操作", () => {
  it("createPrize：默认上架、名称 trim、返回映射字段", () => {
    const db = setupShopDb();
    const prize = createPrize(db, {
      name: "  橡皮  ",
      starCost: 15,
      stock: 3,
    });
    expect(prize).toMatchObject({
      name: "橡皮",
      starCost: 15,
      stock: 3,
      enabled: true,
      photos: [],
    });
    const row = db
      .prepare("SELECT name, enabled FROM prizes WHERE id = ?")
      .get(prize.id) as { name: string; enabled: number };
    expect(row).toEqual({ name: "橡皮", enabled: 1 });

    const disabled = createPrize(db, {
      name: "隐藏奖",
      starCost: 5,
      stock: 0,
      enabled: false,
    });
    expect(disabled.enabled).toBe(false);
    expect(listShopPrizes(db).items.map((p) => p.id)).not.toContain(disabled.id);
  });

  it("createPrize 非法输入抛普通 Error（CHECK 之前的领域校验）", () => {
    const db = setupShopDb();
    expect(() =>
      createPrize(db, { name: "  ", starCost: 10, stock: 1 })
    ).toThrow("奖品名称不能为空");
    expect(() =>
      createPrize(db, { name: "x", starCost: 0, stock: 1 })
    ).toThrow("正整数");
    expect(() =>
      createPrize(db, { name: "x", starCost: 10, stock: -1 })
    ).toThrow("库存");
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM prizes").get() as { n: number }).n
    ).toBe(0);
  });

  it("updatePrize：局部更新并刷新 updated_at，缺失奖品抛 prize_not_found", () => {
    const db = setupShopDb();
    const prize = createPrize(db, { name: "旧名", starCost: 10, stock: 1 });
    db.prepare(
      "UPDATE prizes SET updated_at = '2020-01-01 00:00:00' WHERE id = ?"
    ).run(prize.id);

    const updated = updatePrize(db, prize.id, { name: "新名", stock: 9 });
    expect(updated).toMatchObject({ name: "新名", starCost: 10, stock: 9 });
    const row = db
      .prepare("SELECT updated_at FROM prizes WHERE id = ?")
      .get(prize.id) as { updated_at: string };
    expect(row.updated_at > "2020-01-01 00:00:00").toBe(true);

    expectShopError(
      () => updatePrize(db, "ghost", { name: "x" }),
      "prize_not_found"
    );
    expect(() =>
      updatePrize(db, prize.id, { starCost: 2.5 })
    ).toThrow("正整数");
  });

  it("setEnabled：切换上下架，缺失抛 prize_not_found", () => {
    const db = setupShopDb();
    const prize = createPrize(db, { name: "x", starCost: 10, stock: 1 });
    setEnabled(db, prize.id, false);
    expect(listShopPrizes(db).items).toHaveLength(0);
    setEnabled(db, prize.id, true);
    expect(listShopPrizes(db).items).toHaveLength(1);
    expectShopError(() => setEnabled(db, "ghost", false), "prize_not_found");
  });

  it("deletePrize：有兑换记录抛 has_redemptions 且奖品/照片/流水都保留", () => {
    const db = setupShopDb();
    awardStars(db, "acct-a", 100, "a1");
    seedPrize(db, { id: "p1", stock: 3 });
    seedPhoto(db, "p1", "ph-1", 0, "shop/p1/a.jpg");
    redeem(db, "acct-a", "p1");

    expectShopError(() => deletePrize(db, "p1"), "has_redemptions");
    expect(stockOf(db, "p1")).toBe(2);
    expect(redemptionCount(db, "p1")).toBe(1);
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM prize_photos WHERE prize_id = 'p1'")
          .get() as { n: number }
      ).n
    ).toBe(1);
  });

  it("deletePrize：无记录时删奖品与照片行，返回照片路径清单供清文件", () => {
    const db = setupShopDb();
    seedPrize(db, { id: "p1", stock: 3 });
    seedPhoto(db, "p1", "ph-1", 0, "shop/p1/a.jpg");
    seedPhoto(db, "p1", "ph-2", 1, "shop/p1/b.jpg");
    seedPrize(db, { id: "p2", stock: 1 });

    const paths = deletePrize(db, "p1");
    expect(paths.sort()).toEqual(["shop/p1/a.jpg", "shop/p1/b.jpg"]);
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM prizes").get() as { n: number }).n
    ).toBe(1);
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM prize_photos WHERE prize_id = 'p1'")
          .get() as { n: number }
      ).n
    ).toBe(0);
  });

  it("deletePrize：不存在抛 prize_not_found", () => {
    const db = setupShopDb();
    expectShopError(() => deletePrize(db, "ghost"), "prize_not_found");
  });
});

describe("奖品照片", () => {
  it("addPhoto：追加到最后，sort 逐张递增，上限 3 张", () => {
    const db = setupShopDb();
    seedPrize(db, { id: "p1" });
    const ph1 = addPhoto(db, "p1", "shop/p1/1.jpg");
    const ph2 = addPhoto(db, "p1", "shop/p1/2.jpg");
    const ph3 = addPhoto(db, "p1", "shop/p1/3.jpg");
    expect([ph1.sort, ph2.sort, ph3.sort]).toEqual([0, 1, 2]);
    expect(() => addPhoto(db, "p1", "shop/p1/4.jpg")).toThrow(
      String(MAX_PRIZE_PHOTOS)
    );
    expectShopError(() => addPhoto(db, "ghost", "x.jpg"), "prize_not_found");
    expect(() => addPhoto(db, "p1", "  ")).toThrow("照片路径不能为空");
  });

  it("deletePhoto：剩最后一张抛 last_photo；多张时可删且其余保留", () => {
    const db = setupShopDb();
    seedPrize(db, { id: "p1" });
    seedPhoto(db, "p1", "ph-1", 0);
    expectShopError(() => deletePhoto(db, "ph-1"), "last_photo");

    seedPhoto(db, "p1", "ph-2", 1);
    seedPhoto(db, "p1", "ph-3", 2);
    deletePhoto(db, "ph-2");
    let remaining = db
      .prepare("SELECT id FROM prize_photos WHERE prize_id = 'p1' ORDER BY sort")
      .all() as Array<{ id: string }>;
    expect(remaining.map((r) => r.id)).toEqual(["ph-1", "ph-3"]);
    // 再删一张后只剩最后一张，删除立即受 last_photo 保护
    deletePhoto(db, "ph-3");
    expectShopError(() => deletePhoto(db, "ph-1"), "last_photo");
    remaining = db
      .prepare("SELECT id FROM prize_photos WHERE prize_id = 'p1'")
      .all() as Array<{ id: string }>;
    expect(remaining.map((r) => r.id)).toEqual(["ph-1"]);
    expect(() => deletePhoto(db, "ghost-photo")).toThrow("照片不存在");
  });

  it("reorderPhotos：传入顺序即新 sort，第一个成为首图", () => {
    const db = setupShopDb();
    seedPrize(db, { id: "p1" });
    seedPhoto(db, "p1", "ph-1", 0);
    seedPhoto(db, "p1", "ph-2", 1);
    seedPhoto(db, "p1", "ph-3", 2);

    reorderPhotos(db, "p1", ["ph-3", "ph-1", "ph-2"]);
    const rows = db
      .prepare("SELECT id, sort FROM prize_photos ORDER BY sort")
      .all() as Array<{ id: string; sort: number }>;
    expect(rows).toEqual([
      { id: "ph-3", sort: 0 },
      { id: "ph-1", sort: 1 },
      { id: "ph-2", sort: 2 },
    ]);
    expect(listShopPrizes(db).items[0].photos[0].id).toBe("ph-3");
  });

  it("reorderPhotos：空/缺漏/混入/重复一律拒绝且不改原有顺序", () => {
    const db = setupShopDb();
    seedPrize(db, { id: "p1" });
    seedPhoto(db, "p1", "ph-1", 0);
    seedPhoto(db, "p1", "ph-2", 1);

    expect(() => reorderPhotos(db, "p1", [])).toThrow();
    expect(() => reorderPhotos(db, "p1", ["ph-1"])).toThrow();
    expect(() => reorderPhotos(db, "p1", ["ph-1", "ghost"])).toThrow();
    expect(() => reorderPhotos(db, "p1", ["ph-1", "ph-1"])).toThrow();
    const rows = db
      .prepare("SELECT id, sort FROM prize_photos ORDER BY sort")
      .all() as Array<{ id: string; sort: number }>;
    expect(rows).toEqual([
      { id: "ph-1", sort: 0 },
      { id: "ph-2", sort: 1 },
    ]);
    expectShopError(() => reorderPhotos(db, "ghost", ["ph-1"]), "prize_not_found");
  });
});
