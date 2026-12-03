// PUT /api/admin/shop/prizes/[id]/photos/order（V0.5 票 05）：
// 权限矩阵、重写 sort、首图变化（经 GET /api/shop 验证）、集合严格校验（缺漏/混入/
// 跨奖品/重复/空）→ 400、奖品缺失 404。
import { describe, expect, it } from "vitest";
import { PUT } from "./route";
import { GET as getShop } from "@/app/api/shop/route";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

const ADMIN = "admin@test.com";
const PARENT = "parent@test.com";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function put(
  id: string,
  body: unknown,
  cookie?: string,
  rawBody?: string
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  return PUT(
    new Request(`http://x/api/admin/shop/prizes/${id}/photos/order`, {
      method: "PUT",
      headers,
      body: rawBody ?? JSON.stringify(body),
    }),
    ctx(id)
  );
}

function seedPrize(db: Db, id: string): void {
  db.prepare(
    `INSERT INTO prizes (id, name, star_cost, stock, enabled)
     VALUES (?, ?, 30, 5, 1)`
  ).run(id, `奖品-${id}`);
}

function seedPhoto(
  db: Db,
  prizeId: string,
  photoId: string,
  sort: number
): void {
  db.prepare(
    "INSERT INTO prize_photos (id, prize_id, path, sort) VALUES (?, ?, ?, ?)"
  ).run(photoId, prizeId, `shop/${prizeId}/${photoId}.jpg`, sort);
}

function sortOrder(db: Db, prizeId: string): string[] {
  return (
    db
      .prepare(
        "SELECT id FROM prize_photos WHERE prize_id = ? ORDER BY sort, rowid"
      )
      .all(prizeId) as Array<{ id: string }>
  ).map((row) => row.id);
}

describe("PUT /api/admin/shop/prizes/[id]/photos/order", () => {
  it("权限矩阵：未登录 401、家庭账号 403、管理员 200", async () => {
    const db = setupDb("ra-admin-shop-order");
    seedPrize(db, "p1");
    seedPhoto(db, "p1", "photo-a", 0);
    seedPhoto(db, "p1", "photo-b", 1);
    const parent = sessionCookieFor(PARENT);
    const admin = sessionCookieFor(ADMIN, true);

    expect((await put("p1", { ids: ["photo-b", "photo-a"] })).status).toBe(401);
    expect(
      (await put("p1", { ids: ["photo-b", "photo-a"] }, parent)).status
    ).toBe(403);

    const res = await put("p1", { ids: ["photo-b", "photo-a"] }, admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("重排后 sort 更新、首图变化，GET /api/shop 返回新顺序", async () => {
    const db = setupDb("ra-admin-shop-order");
    seedPrize(db, "p1");
    seedPhoto(db, "p1", "photo-a", 0);
    seedPhoto(db, "p1", "photo-b", 1);
    seedPhoto(db, "p1", "photo-c", 2);
    const admin = sessionCookieFor(ADMIN, true);
    const parent = sessionCookieFor(PARENT);

    const before = await (
      await getShop(
        new Request("http://x/api/shop", { headers: { cookie: parent } })
      )
    ).json();
    expect(before.prizes.items[0].photos).toEqual([
      "/api/media/shop/p1/photo-a.jpg",
      "/api/media/shop/p1/photo-b.jpg",
      "/api/media/shop/p1/photo-c.jpg",
    ]);

    const res = await put(
      "p1",
      { ids: ["photo-c", "photo-a", "photo-b"] },
      admin
    );
    expect(res.status).toBe(200);
    expect(sortOrder(db, "p1")).toEqual(["photo-c", "photo-a", "photo-b"]);

    const after = await (
      await getShop(
        new Request("http://x/api/shop", { headers: { cookie: parent } })
      )
    ).json();
    expect(after.prizes.items[0].photos).toEqual([
      "/api/media/shop/p1/photo-c.jpg",
      "/api/media/shop/p1/photo-a.jpg",
      "/api/media/shop/p1/photo-b.jpg",
    ]);
  });

  it("集合校验 400：缺漏、混入他奖品、重复、空、非法 body", async () => {
    const db = setupDb("ra-admin-shop-order");
    seedPrize(db, "p1");
    seedPrize(db, "p2");
    seedPhoto(db, "p1", "photo-a", 0);
    seedPhoto(db, "p1", "photo-b", 1);
    seedPhoto(db, "p2", "photo-foreign", 0);
    const admin = sessionCookieFor(ADMIN, true);

    // 通过 zod 但集合与现有照片不一致 → INVALID_ORDER
    for (const body of [
      { ids: ["photo-a"] },
      { ids: ["photo-a", "photo-b", "photo-foreign"] },
      { ids: ["photo-a", "photo-a"] },
      { ids: [] },
    ]) {
      const res = await put("p1", body, admin);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("INVALID_ORDER");
    }

    // body 形状不合法 → BAD_REQUEST
    for (const body of [{ ids: "photo-a" }, {}, { ids: [1, 2] }]) {
      const res = await put("p1", body, admin);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("BAD_REQUEST");
    }

    const notJson = await put("p1", null, admin, "not-json");
    expect(notJson.status).toBe(400);
    expect((await notJson.json()).error.code).toBe("BAD_REQUEST");
    // 失败不改变原顺序，也不影响其他奖品
    expect(sortOrder(db, "p1")).toEqual(["photo-a", "photo-b"]);
    expect(sortOrder(db, "p2")).toEqual(["photo-foreign"]);
  });

  it("奖品不存在 404 prize_not_found", async () => {
    setupDb("ra-admin-shop-order");
    const admin = sessionCookieFor(ADMIN, true);
    const res = await put("missing", { ids: ["x"] }, admin);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("prize_not_found");
  });
});
