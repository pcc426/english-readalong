// GET /api/shop（V0.5 票 04）：可用星星 + 已上架奖品分页（pageSize 固定 12）。
// 锁定：401、字段形状、只含 enabled、售罄 soldOut、照片 /api/media/shop/... URL、
// 分页缺省/越界/忽略前端 pageSize。
import { describe, expect, it } from "vitest";
import { GET } from "./route";
import { SHOP_PAGE_SIZE } from "./shared";
import { findAccountByEmail } from "@/lib/auth/accounts";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

function get(cookie?: string, query = ""): Response {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return GET(new Request(`http://x/api/shop${query}`, { headers }));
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

function seedPhoto(db: Db, prizeId: string, photoId: string, sort: number): void {
  db.prepare(
    "INSERT INTO prize_photos (id, prize_id, path, sort) VALUES (?, ?, ?, ?)"
  ).run(photoId, prizeId, `shop/${prizeId}/${photoId}.jpg`, sort);
}

function awardStars(db: Db, accountId: string, stars: number, tag: string): void {
  db.prepare(
    `INSERT INTO star_ledger
       (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
     VALUES (?, 'run', 'u1', ?, ?, ?, 0, '2026-12-01', '2026-11-30')`
  ).run(accountId, `run-${tag}`, stars, stars);
}

describe("GET /api/shop", () => {
  it("未登录 401", async () => {
    setupDb("ra-shop-api");
    const res = await get();
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("家庭账号可用：可用星星、只含上架、售罄 soldOut、照片媒体 URL 与严格字段", async () => {
    const db = setupDb("ra-shop-api");
    const cookie = sessionCookieFor("parent@test.com");
    const account = findAccountByEmail(db, "parent@test.com")!;
    awardStars(db, account.id, 80, "a");

    seedPrize(db, { id: "prize-old", name: "橡皮", starCost: 30, stock: 2, createdAt: "2026-12-01 09:00:00" });
    seedPrize(db, { id: "prize-new", name: "贴纸", starCost: 10, stock: 0, createdAt: "2026-12-02 09:00:00" });
    seedPrize(db, { id: "prize-off", name: "下架品", starCost: 5, stock: 9, enabled: false });
    seedPhoto(db, "prize-old", "p2", 1);
    seedPhoto(db, "prize-old", "p1", 0);
    seedPhoto(db, "prize-new", "p3", 0);

    const res = await get(cookie);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.availableStars).toBe(80);
    // 售罄品照常返回、下架品不返回；新到旧
    expect(body.prizes.total).toBe(2);
    expect(body.prizes.page).toBe(1);
    expect(body.prizes.pageSize).toBe(12);
    expect(body.prizes.items.map((p: { id: string }) => p.id)).toEqual([
      "prize-new",
      "prize-old",
    ]);

    const [newPrize, oldPrize] = body.prizes.items;
    // 家庭端只暴露卡片字段（不泄漏 stock 等内部字段）
    expect(Object.keys(oldPrize).sort()).toEqual([
      "id",
      "name",
      "photos",
      "soldOut",
      "starCost",
    ]);
    expect(newPrize).toMatchObject({
      id: "prize-new",
      name: "贴纸",
      starCost: 10,
      soldOut: true,
    });
    expect(oldPrize).toMatchObject({
      id: "prize-old",
      name: "橡皮",
      starCost: 30,
      soldOut: false,
    });
    // 照片按 sort 排序，输出为鉴权媒体路由 URL
    expect(oldPrize.photos).toEqual([
      "/api/media/shop/prize-old/p1.jpg",
      "/api/media/shop/prize-old/p2.jpg",
    ]);
    expect(newPrize.photos).toEqual(["/api/media/shop/prize-new/p3.jpg"]);
  });

  it("分页：缺省第 1 页、越界空页、非法 page 回落 1、前端 pageSize 被忽略", async () => {
    const db = setupDb("ra-shop-api");
    const cookie = sessionCookieFor("parent@test.com");
    for (let i = 0; i < 13; i += 1) {
      seedPrize(db, { id: `prize-${i}`, createdAt: `2026-12-01 10:00:${String(i).padStart(2, "0")}` });
    }

    const first = await (await get(cookie)).json();
    expect(first.prizes.total).toBe(13);
    expect(first.prizes.page).toBe(1);
    expect(first.prizes.pageSize).toBe(SHOP_PAGE_SIZE);
    expect(first.prizes.items).toHaveLength(12);

    const second = await (await get(cookie, "?page=2")).json();
    expect(second.prizes.page).toBe(2);
    expect(second.prizes.items).toHaveLength(1);

    const beyond = await (await get(cookie, "?page=99")).json();
    expect(beyond.prizes.page).toBe(99);
    expect(beyond.prizes.total).toBe(13);
    expect(beyond.prizes.items).toEqual([]);

    const badPage = await (await get(cookie, "?page=abc")).json();
    expect(badPage.prizes.page).toBe(1);
    expect(badPage.prizes.items).toHaveLength(12);

    // pageSize 服务端固定，query 传值无效
    const overridden = await (await get(cookie, "?pageSize=1")).json();
    expect(overridden.prizes.pageSize).toBe(SHOP_PAGE_SIZE);
    expect(overridden.prizes.items).toHaveLength(12);
  });
});
