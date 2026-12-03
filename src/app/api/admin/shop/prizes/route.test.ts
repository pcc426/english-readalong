// GET/POST /api/admin/shop/prizes（V0.5 票 05）：
// 权限矩阵、含下架、redeemCount、照片顺序与 URL、固定每页 5 条、
// 新建成功与输入校验 400。
import { describe, expect, it } from "vitest";
import { GET, POST } from "./route";
import { ADMIN_PRIZES_PAGE_SIZE } from "../shared";
import { findAccountByEmail } from "@/lib/auth/accounts";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

const ADMIN = "admin@test.com";
const PARENT = "parent@test.com";

function get(cookie?: string, query = ""): Response {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return GET(new Request(`http://x/api/admin/shop/prizes${query}`, { headers }));
}

function post(body: unknown, cookie?: string, rawBody?: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  return POST(
    new Request("http://x/api/admin/shop/prizes", {
      method: "POST",
      headers,
      body: rawBody ?? JSON.stringify(body),
    })
  );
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

function seedRedemption(
  db: Db,
  input: { id: string; accountId: string; prizeId: string; createdAt?: string }
): void {
  db.prepare(
    `INSERT INTO star_redemptions (id, account_id, prize_id, prize_name, stars, created_at)
     VALUES (?, ?, ?, '快照名', 10, ?)`
  ).run(
    input.id,
    input.accountId,
    input.prizeId,
    input.createdAt ?? "2026-12-01 10:00:00"
  );
}

describe("GET /api/admin/shop/prizes", () => {
  it("权限矩阵：未登录 401、家庭账号 403、管理员 200", async () => {
    setupDb("ra-admin-prizes");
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

  it("含下架奖品、每行 redeemCount、照片按 sort 给出 id+URL、严格字段", async () => {
    const db = setupDb("ra-admin-prizes");
    const adminCookie = sessionCookieFor(ADMIN, true);
    // 建一个真实账号作为兑换人（FK 未开启，但保持数据真实）
    sessionCookieFor(PARENT);
    const account = findAccountByEmail(db, PARENT)!;

    seedPrize(db, {
      id: "p-on",
      name: "橡皮",
      starCost: 30,
      stock: 2,
      createdAt: "2026-12-02 10:00:00",
    });
    seedPrize(db, {
      id: "p-off",
      name: "下架品",
      starCost: 5,
      stock: 9,
      enabled: false,
      createdAt: "2026-12-01 10:00:00",
    });
    seedPhoto(db, "p-on", "photo-b", 1);
    seedPhoto(db, "p-on", "photo-a", 0);
    seedRedemption(db, { id: "r1", accountId: account.id, prizeId: "p-on" });
    seedRedemption(db, { id: "r2", accountId: account.id, prizeId: "p-on" });

    const body = await (await get(adminCookie)).json();
    expect(body.total).toBe(2);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(ADMIN_PRIZES_PAGE_SIZE);
    expect(body.items.map((p: { id: string }) => p.id)).toEqual([
      "p-on",
      "p-off",
    ]);

    const [on, off] = body.items;
    expect(Object.keys(on).sort()).toEqual([
      "createdAt",
      "enabled",
      "id",
      "name",
      "photos",
      "redeemCount",
      "starCost",
      "stock",
      "updatedAt",
    ]);
    expect(on).toMatchObject({
      id: "p-on",
      name: "橡皮",
      starCost: 30,
      stock: 2,
      enabled: true,
      redeemCount: 2,
    });
    expect(on.photos).toEqual([
      { id: "photo-a", url: "/api/media/shop/p-on/photo-a.jpg" },
      { id: "photo-b", url: "/api/media/shop/p-on/photo-b.jpg" },
    ]);
    expect(off).toMatchObject({ id: "p-off", enabled: false, redeemCount: 0 });
    expect(off.photos).toEqual([]);
  });

  it("分页固定 5 条：第 2 页、越界空页、非法 page 回落 1、前端 pageSize 被忽略", async () => {
    const db = setupDb("ra-admin-prizes");
    const admin = sessionCookieFor(ADMIN, true);
    for (let i = 0; i < 6; i += 1) {
      seedPrize(db, {
        id: `p-${i}`,
        createdAt: `2026-12-01 10:00:0${i}`,
      });
    }

    const first = await (await get(admin)).json();
    expect(first.total).toBe(6);
    expect(first.items).toHaveLength(5);

    const second = await (await get(admin, "?page=2")).json();
    expect(second.page).toBe(2);
    expect(second.items).toHaveLength(1);

    const beyond = await (await get(admin, "?page=99")).json();
    expect(beyond.page).toBe(99);
    expect(beyond.total).toBe(6);
    expect(beyond.items).toEqual([]);

    const badPage = await (await get(admin, "?page=abc")).json();
    expect(badPage.page).toBe(1);
    expect(badPage.items).toHaveLength(5);

    const overridden = await (await get(admin, "?pageSize=1")).json();
    expect(overridden.pageSize).toBe(ADMIN_PRIZES_PAGE_SIZE);
    expect(overridden.items).toHaveLength(5);
  });
});

describe("POST /api/admin/shop/prizes", () => {
  it("权限矩阵：未登录 401、家庭账号 403、管理员 201", async () => {
    setupDb("ra-admin-prizes");
    const parent = sessionCookieFor(PARENT);
    const admin = sessionCookieFor(ADMIN, true);
    const valid = { name: "贴纸", starCost: 10, stock: 3 };

    expect((await post(valid)).status).toBe(401);
    expect((await post(valid, parent)).status).toBe(403);

    const res = await post(valid, admin);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.prize).toMatchObject({
      name: "贴纸",
      starCost: 10,
      stock: 3,
      enabled: true,
      redeemCount: 0,
      photos: [],
    });
    expect(body.prize.id).toBeTruthy();
  });

  it("新建落库：名称去首尾空格、enabled=false 保留、createdAt 有值", async () => {
    const db = setupDb("ra-admin-prizes");
    const admin = sessionCookieFor(ADMIN, true);

    const res = await post(
      { name: "  盲盒  ", starCost: 88, stock: 0, enabled: false },
      admin
    );
    expect(res.status).toBe(201);
    const { prize } = await res.json();
    expect(prize).toMatchObject({
      name: "盲盒",
      starCost: 88,
      stock: 0,
      enabled: false,
    });
    expect(prize.createdAt).toBeTruthy();
    expect(prize.updatedAt).toBeTruthy();

    const row = db.prepare("SELECT * FROM prizes WHERE id = ?").get(prize.id) as {
      name: string;
      star_cost: number;
      stock: number;
      enabled: number;
    };
    expect(row).toMatchObject({
      name: "盲盒",
      star_cost: 88,
      stock: 0,
      enabled: 0,
    });
  });

  it("输入校验 400：名称空、星数非正整数、库存负数/非整数、缺字段、非 JSON", async () => {
    setupDb("ra-admin-prizes");
    const admin = sessionCookieFor(ADMIN, true);

    for (const body of [
      { name: "", starCost: 10, stock: 1 },
      { name: "   ", starCost: 10, stock: 1 },
      { name: "x", starCost: 0, stock: 1 },
      { name: "x", starCost: -3, stock: 1 },
      { name: "x", starCost: 1.5, stock: 1 },
      { name: "x", starCost: 10, stock: -1 },
      { name: "x", starCost: 10, stock: 1.5 },
      { name: "x", starCost: 10 },
      { starCost: 10, stock: 1 },
      { name: "x", starCost: "10", stock: 1 },
    ]) {
      const res = await post(body, admin);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("BAD_REQUEST");
    }

    const notJson = await post(null, admin, "not-json");
    expect(notJson.status).toBe(400);
    expect((await notJson.json()).error.code).toBe("BAD_REQUEST");
  });
});
