// GET /api/shop/redemptions（V0.5 票 04）：本账号兑换记录，新到旧，pageSize 固定 5。
// 锁定：401、账号隔离、排序、分页缺省/越界、忽略前端 pageSize。
import { describe, expect, it } from "vitest";
import { GET } from "./route";
import { REDEMPTIONS_PAGE_SIZE } from "../shared";
import { findAccountByEmail } from "@/lib/auth/accounts";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

function get(cookie?: string, query = ""): Response {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return GET(new Request(`http://x/api/shop/redemptions${query}`, { headers }));
}

function seedRedemption(
  db: Db,
  input: { id: string; accountId: string; prizeName: string; stars: number; createdAt: string }
): void {
  db.prepare(
    `INSERT INTO star_redemptions (id, account_id, prize_id, prize_name, stars, created_at)
     VALUES (?, ?, 'prize-1', ?, ?, ?)`
  ).run(input.id, input.accountId, input.prizeName, input.stars, input.createdAt);
}

describe("GET /api/shop/redemptions", () => {
  it("未登录 401", async () => {
    setupDb("ra-shop-redemptions");
    const res = await get();
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("只返回本账号记录，新到旧，pageSize 固定 5", async () => {
    const db = setupDb("ra-shop-redemptions");
    const cookie = sessionCookieFor("parent@test.com");
    const parent = findAccountByEmail(db, "parent@test.com")!;
    const otherCookie = sessionCookieFor("other@test.com");
    const other = findAccountByEmail(db, "other@test.com")!;

    for (let i = 0; i < 6; i += 1) {
      seedRedemption(db, {
        id: `r-${i}`,
        accountId: parent.id,
        prizeName: `奖品${i}`,
        stars: i + 1,
        createdAt: `2026-12-01 10:00:0${i}`,
      });
    }
    seedRedemption(db, {
      id: "r-other",
      accountId: other.id,
      prizeName: "他人奖品",
      stars: 9,
      createdAt: "2026-12-02 10:00:00",
    });

    const res = await get(cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(6);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(REDEMPTIONS_PAGE_SIZE);
    expect(body.items).toHaveLength(5);
    // 新到旧：第 5 条最早的在后面
    expect(body.items.map((r: { prizeName: string }) => r.prizeName)).toEqual([
      "奖品5",
      "奖品4",
      "奖品3",
      "奖品2",
      "奖品1",
    ]);
    expect(body.items[0]).toMatchObject({ prizeName: "奖品5", stars: 6 });
    expect(body.items[0].createdAt).toBe("2026-12-01 10:00:05");

    // 另一账号只看到自己的一条
    const otherBody = await (await get(otherCookie)).json();
    expect(otherBody.total).toBe(1);
    expect(otherBody.items[0].prizeName).toBe("他人奖品");
  });

  it("分页：第 2 页、越界空页、非法 page 回落 1、前端 pageSize 被忽略", async () => {
    const db = setupDb("ra-shop-redemptions");
    const cookie = sessionCookieFor("parent@test.com");
    const parent = findAccountByEmail(db, "parent@test.com")!;
    for (let i = 0; i < 6; i += 1) {
      seedRedemption(db, {
        id: `r-${i}`,
        accountId: parent.id,
        prizeName: `奖品${i}`,
        stars: 1,
        createdAt: `2026-12-01 10:00:0${i}`,
      });
    }

    const second = await (await get(cookie, "?page=2")).json();
    expect(second.page).toBe(2);
    expect(second.items).toHaveLength(1);
    expect(second.items[0].prizeName).toBe("奖品0");

    const beyond = await (await get(cookie, "?page=99")).json();
    expect(beyond.page).toBe(99);
    expect(beyond.total).toBe(6);
    expect(beyond.items).toEqual([]);

    const badPage = await (await get(cookie, "?page=abc")).json();
    expect(badPage.page).toBe(1);
    expect(badPage.items).toHaveLength(5);

    const overridden = await (await get(cookie, "?pageSize=100")).json();
    expect(overridden.pageSize).toBe(REDEMPTIONS_PAGE_SIZE);
    expect(overridden.items).toHaveLength(5);
  });
});
