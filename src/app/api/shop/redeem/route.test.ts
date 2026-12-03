// POST /api/shop/redeem（V0.5 票 04）：登录校验、body 校验、成功端到端、
// 三种业务错误码与状态码映射、管理员同家庭身份、重复提交不产生两行流水。
import { describe, expect, it } from "vitest";
import { POST } from "./route";
import { findAccountByEmail } from "@/lib/auth/accounts";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

function post(body: unknown, cookie?: string, rawBody?: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  return POST(
    new Request("http://x/api/shop/redeem", {
      method: "POST",
      headers,
      body: rawBody ?? JSON.stringify(body),
    })
  );
}

function seedPrize(
  db: Db,
  input: { id: string; name?: string; starCost?: number; stock?: number; enabled?: boolean }
): void {
  db.prepare(
    `INSERT INTO prizes (id, name, star_cost, stock, enabled)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.name ?? "橡皮",
    input.starCost ?? 30,
    input.stock ?? 1,
    input.enabled === false ? 0 : 1
  );
}

function awardStars(db: Db, accountId: string, stars: number, tag: string): void {
  db.prepare(
    `INSERT INTO star_ledger
       (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
     VALUES (?, 'run', 'u1', ?, ?, ?, 0, '2026-12-01', '2026-11-30')`
  ).run(accountId, `run-${tag}`, stars, stars);
}

function stockOf(db: Db, prizeId: string): number {
  return (
    db.prepare("SELECT stock FROM prizes WHERE id = ?").get(prizeId) as {
      stock: number;
    }
  ).stock;
}

function redemptionRows(db: Db, accountId: string): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM star_redemptions WHERE account_id = ?")
      .get(accountId) as { n: number }
  ).n;
}

function ledgerRows(db: Db, accountId: string): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM star_ledger WHERE account_id = ?")
      .get(accountId) as { n: number }
  ).n;
}

describe("POST /api/shop/redeem", () => {
  it("未登录 401", async () => {
    setupDb("ra-shop-redeem");
    const res = await post({ prizeId: "prize-1" });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("body 非法 400 BAD_REQUEST（缺 prizeId / 类型不对 / 非 JSON）", async () => {
    setupDb("ra-shop-redeem");
    const cookie = sessionCookieFor("parent@test.com");
    expect((await post({}, cookie)).status).toBe(400);
    expect((await post({ prizeId: 123 }, cookie)).status).toBe(400);
    const notJson = await post(null, cookie, "not-json");
    expect(notJson.status).toBe(400);
    expect((await notJson.json()).error.code).toBe("BAD_REQUEST");
  });

  it("成功端到端：扣库存 1、只写兑换流水（不写账本）、返回消耗/剩余/记录快照", async () => {
    const db = setupDb("ra-shop-redeem");
    const cookie = sessionCookieFor("parent@test.com");
    const account = findAccountByEmail(db, "parent@test.com")!;
    awardStars(db, account.id, 100, "a");
    seedPrize(db, { id: "prize-1", name: "橡皮", starCost: 30, stock: 2 });

    const res = await post({ prizeId: "prize-1" }, cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.starsSpent).toBe(30);
    expect(body.remainingStars).toBe(70);
    expect(body.redemption).toMatchObject({
      accountId: account.id,
      prizeId: "prize-1",
      prizeName: "橡皮",
      stars: 30,
    });
    expect(body.redemption.id).toBeTruthy();
    expect(body.redemption.createdAt).toBeTruthy();

    // 库存扣 1，流水 1 行，账本原样（兑换不写 star_ledger）
    expect(stockOf(db, "prize-1")).toBe(1);
    expect(redemptionRows(db, account.id)).toBe(1);
    expect(ledgerRows(db, account.id)).toBe(1);
  });

  it("管理员账号也能以家庭身份兑换（不做特殊拦截）", async () => {
    const db = setupDb("ra-shop-redeem");
    const cookie = sessionCookieFor("admin@test.com", true);
    const admin = findAccountByEmail(db, "admin@test.com")!;
    expect(admin.isAdmin).toBe(true);
    awardStars(db, admin.id, 40, "admin");
    seedPrize(db, { id: "prize-1", starCost: 20, stock: 1 });

    const res = await post({ prizeId: "prize-1" }, cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.remainingStars).toBe(20);
    expect(redemptionRows(db, admin.id)).toBe(1);
  });

  it("可用星星不足 402 insufficient_stars，不写流水不扣库存", async () => {
    const db = setupDb("ra-shop-redeem");
    const cookie = sessionCookieFor("parent@test.com");
    const account = findAccountByEmail(db, "parent@test.com")!;
    awardStars(db, account.id, 10, "a");
    seedPrize(db, { id: "prize-1", starCost: 30, stock: 3 });

    const res = await post({ prizeId: "prize-1" }, cookie);
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error.code).toBe("insufficient_stars");
    expect(body.error.message).toBeTruthy();
    expect(redemptionRows(db, account.id)).toBe(0);
    expect(stockOf(db, "prize-1")).toBe(3);
  });

  it("售罄 409 out_of_stock", async () => {
    const db = setupDb("ra-shop-redeem");
    const cookie = sessionCookieFor("parent@test.com");
    const account = findAccountByEmail(db, "parent@test.com")!;
    awardStars(db, account.id, 100, "a");
    seedPrize(db, { id: "prize-1", starCost: 10, stock: 0 });

    const res = await post({ prizeId: "prize-1" }, cookie);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("out_of_stock");
    expect(redemptionRows(db, account.id)).toBe(0);
  });

  it("奖品不存在或已下架 404 prize_not_found", async () => {
    const db = setupDb("ra-shop-redeem");
    const cookie = sessionCookieFor("parent@test.com");
    const account = findAccountByEmail(db, "parent@test.com")!;
    awardStars(db, account.id, 100, "a");
    seedPrize(db, { id: "prize-off", starCost: 10, stock: 5, enabled: false });

    const missing = await post({ prizeId: "nope" }, cookie);
    expect(missing.status).toBe(404);
    expect((await missing.json()).error.code).toBe("prize_not_found");

    const disabled = await post({ prizeId: "prize-off" }, cookie);
    expect(disabled.status).toBe(404);
    expect((await disabled.json()).error.code).toBe("prize_not_found");
    expect(redemptionRows(db, account.id)).toBe(0);
    expect(stockOf(db, "prize-off")).toBe(5);
  });

  it("重复提交：库存 1 时第二次 409，只有一行流水（事务条件 UPDATE 兜底）", async () => {
    const db = setupDb("ra-shop-redeem");
    const cookie = sessionCookieFor("parent@test.com");
    const account = findAccountByEmail(db, "parent@test.com")!;
    awardStars(db, account.id, 100, "a");
    seedPrize(db, { id: "prize-1", starCost: 10, stock: 1 });

    const first = await post({ prizeId: "prize-1" }, cookie);
    expect(first.status).toBe(200);
    expect((await first.json()).remainingStars).toBe(90);

    const replay = await post({ prizeId: "prize-1" }, cookie);
    expect(replay.status).toBe(409);
    expect((await replay.json()).error.code).toBe("out_of_stock");

    expect(redemptionRows(db, account.id)).toBe(1);
    expect(stockOf(db, "prize-1")).toBe(0);
  });
});
