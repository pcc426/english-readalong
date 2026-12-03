// GET /api/admin/shop/redemptions（V0.5 票 05）：
// 权限矩阵、全量 join 账号 email、新到旧、固定每页 10 条、分页与 pageSize 忽略。
import { describe, expect, it } from "vitest";
import { GET } from "./route";
import { ADMIN_REDEMPTIONS_PAGE_SIZE } from "../shared";
import { findAccountByEmail } from "@/lib/auth/accounts";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

const ADMIN = "admin@test.com";
const PARENT = "parent@test.com";
const OTHER = "other@test.com";

function get(cookie?: string, query = ""): Response {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return GET(
    new Request(`http://x/api/admin/shop/redemptions${query}`, { headers })
  );
}

function seedRedemption(
  db: Db,
  input: {
    id: string;
    accountId: string;
    prizeName?: string;
    stars?: number;
    createdAt: string;
  }
): void {
  db.prepare(
    `INSERT INTO star_redemptions (id, account_id, prize_id, prize_name, stars, created_at)
     VALUES (?, ?, 'prize-1', ?, ?, ?)`
  ).run(
    input.id,
    input.accountId,
    input.prizeName ?? "橡皮",
    input.stars ?? 10,
    input.createdAt
  );
}

describe("GET /api/admin/shop/redemptions", () => {
  it("权限矩阵：未登录 401、家庭账号 403、管理员 200", async () => {
    setupDb("ra-admin-redemptions");
    const parent = sessionCookieFor(PARENT);
    const admin = sessionCookieFor(ADMIN, true);

    const anonymous = await get();
    expect(anonymous.status).toBe(401);
    expect((await anonymous.json()).error.code).toBe("UNAUTHORIZED");

    const family = await get(parent);
    expect(family.status).toBe(403);
    expect((await family.json()).error.code).toBe("FORBIDDEN");

    expect((await get(admin)).status).toBe(200);
  });

  it("全量 join email、新到旧、固定每页 10 条", async () => {
    const db = setupDb("ra-admin-redemptions");
    const admin = sessionCookieFor(ADMIN, true);
    sessionCookieFor(PARENT);
    sessionCookieFor(OTHER);
    const parent = findAccountByEmail(db, PARENT)!;
    const other = findAccountByEmail(db, OTHER)!;

    for (let i = 0; i < 11; i += 1) {
      seedRedemption(db, {
        id: `r-${i}`,
        accountId: parent.id,
        prizeName: `奖品${i}`,
        stars: i + 1,
        createdAt: `2026-12-01 10:00:${String(i).padStart(2, "0")}`,
      });
    }
    seedRedemption(db, {
      id: "r-other",
      accountId: other.id,
      prizeName: "他人奖品",
      stars: 99,
      createdAt: "2026-12-02 10:00:00",
    });

    const first = await (await get(admin)).json();
    expect(first.total).toBe(12);
    expect(first.page).toBe(1);
    expect(first.pageSize).toBe(ADMIN_REDEMPTIONS_PAGE_SIZE);
    expect(first.pageSize).toBe(10);
    expect(first.items).toHaveLength(10);
    // 新到旧：另账号那条最新
    expect(first.items[0]).toMatchObject({
      prizeName: "他人奖品",
      stars: 99,
      accountEmail: OTHER,
    });
    expect(first.items[0].createdAt).toBe("2026-12-02 10:00:00");
    expect(first.items[1]).toMatchObject({
      prizeName: "奖品10",
      stars: 11,
      accountEmail: PARENT,
    });

    const second = await (await get(admin, "?page=2")).json();
    expect(second.page).toBe(2);
    expect(second.items.map((r: { prizeName: string }) => r.prizeName)).toEqual([
      "奖品1",
      "奖品0",
    ]);

    const beyond = await (await get(admin, "?page=99")).json();
    expect(beyond.page).toBe(99);
    expect(beyond.total).toBe(12);
    expect(beyond.items).toEqual([]);

    const overridden = await (await get(admin, "?pageSize=1")).json();
    expect(overridden.pageSize).toBe(ADMIN_REDEMPTIONS_PAGE_SIZE);
    expect(overridden.items).toHaveLength(10);
  });
});
