// PATCH/DELETE /api/admin/shop/prizes/[id]（V0.5 票 05）：
// 权限矩阵、局部更新、校验 400、404；删除时 409 has_redemptions、
// 成功删库并清空临时 UPLOADS_DIR 下的奖品照片目录。
import { afterEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DELETE, PATCH } from "./route";
import { findAccountByEmail } from "@/lib/auth/accounts";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

const ADMIN = "admin@test.com";
const PARENT = "parent@test.com";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function patch(
  id: string,
  body: unknown,
  cookie?: string,
  rawBody?: string
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  return PATCH(
    new Request(`http://x/api/admin/shop/prizes/${id}`, {
      method: "PATCH",
      headers,
      body: rawBody ?? JSON.stringify(body),
    }),
    ctx(id)
  );
}

function del(id: string, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return DELETE(
    new Request(`http://x/api/admin/shop/prizes/${id}`, {
      method: "DELETE",
      headers,
    }),
    ctx(id)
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
  }
): void {
  db.prepare(
    `INSERT INTO prizes (id, name, star_cost, stock, enabled)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    input.id,
    input.name ?? "橡皮",
    input.starCost ?? 30,
    input.stock ?? 2,
    input.enabled === false ? 0 : 1
  );
}

function seedPhoto(db: Db, prizeId: string, photoId: string): string {
  const rel = `shop/${prizeId}/${photoId}.jpg`;
  db.prepare(
    "INSERT INTO prize_photos (id, prize_id, path, sort) VALUES (?, ?, ?, 0)"
  ).run(photoId, prizeId, rel);
  return rel;
}

function prizeRow(db: Db, id: string) {
  return db.prepare("SELECT * FROM prizes WHERE id = ?").get(id);
}

const uploadsCleanups: string[] = [];
afterEach(() => {
  for (const dir of uploadsCleanups) rmSync(dir, { recursive: true, force: true });
  uploadsCleanups.length = 0;
  delete process.env.UPLOADS_DIR;
});

/** 临时 uploads 根：按 prize 目录写实体文件，供删除联动断言 */
function setupUploads(): string {
  const root = mkdtempSync(path.join(tmpdir(), "ra-admin-shop-prizes-"));
  process.env.UPLOADS_DIR = root;
  uploadsCleanups.push(root);
  return root;
}

describe("PATCH /api/admin/shop/prizes/[id]", () => {
  it("权限矩阵：未登录 401、家庭账号 403、管理员 200", async () => {
    const db = setupDb("ra-admin-prize-patch");
    seedPrize(db, { id: "p1" });
    const parent = sessionCookieFor(PARENT);
    const admin = sessionCookieFor(ADMIN, true);

    expect((await patch("p1", { stock: 4 })).status).toBe(401);
    expect((await patch("p1", { stock: 4 }, parent)).status).toBe(403);
    expect((await patch("p1", { stock: 4 }, admin)).status).toBe(200);
  });

  it("仅更新传入字段，其余保持不变", async () => {
    const db = setupDb("ra-admin-prize-patch");
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, {
      id: "p1",
      name: "橡皮",
      starCost: 30,
      stock: 2,
      enabled: true,
    });

    const res = await patch("p1", { name: "  大橡皮  " }, admin);
    expect(res.status).toBe(200);
    const { prize } = await res.json();
    expect(prize).toMatchObject({
      id: "p1",
      name: "大橡皮",
      starCost: 30,
      stock: 2,
      enabled: true,
      redeemCount: 0,
    });
    expect(db.prepare("SELECT * FROM prizes WHERE id = 'p1'").get()).toMatchObject(
      { name: "大橡皮", star_cost: 30, stock: 2, enabled: 1 }
    );

    // 库存可随时改小/清零，不做下限校验；上架开关独立
    const second = await patch("p1", { stock: 0, enabled: false }, admin);
    expect(second.status).toBe(200);
    expect((await second.json()).prize).toMatchObject({
      name: "大橡皮",
      starCost: 30,
      stock: 0,
      enabled: false,
    });
  });

  it("回包带实时 redeemCount", async () => {
    const db = setupDb("ra-admin-prize-patch");
    const admin = sessionCookieFor(ADMIN, true);
    sessionCookieFor(PARENT);
    const account = findAccountByEmail(db, PARENT)!;
    seedPrize(db, { id: "p1" });
    db.prepare(
      `INSERT INTO star_redemptions (id, account_id, prize_id, prize_name, stars)
       VALUES ('r1', ?, 'p1', '橡皮', 30)`
    ).run(account.id);

    const res = await patch("p1", { stock: 5 }, admin);
    expect((await res.json()).prize.redeemCount).toBe(1);
  });

  it("输入校验 400：空名、非正整数星数、负库存/非整数、非 JSON", async () => {
    const db = setupDb("ra-admin-prize-patch");
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, { id: "p1" });

    for (const body of [
      { name: "" },
      { name: "   " },
      { starCost: 0 },
      { starCost: -1 },
      { starCost: 1.2 },
      { stock: -1 },
      { stock: 2.5 },
      { enabled: "yes" },
    ]) {
      const res = await patch("p1", body, admin);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("BAD_REQUEST");
    }
    const notJson = await patch("p1", null, admin, "not-json");
    expect(notJson.status).toBe(400);
  });

  it("奖品不存在 404 prize_not_found", async () => {
    setupDb("ra-admin-prize-patch");
    const admin = sessionCookieFor(ADMIN, true);
    const res = await patch("missing", { stock: 1 }, admin);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("prize_not_found");
  });
});

describe("DELETE /api/admin/shop/prizes/[id]", () => {
  it("权限矩阵：未登录 401、家庭账号 403、管理员 200", async () => {
    const db = setupDb("ra-admin-prize-delete");
    seedPrize(db, { id: "p1" });
    const parent = sessionCookieFor(PARENT);
    const admin = sessionCookieFor(ADMIN, true);

    expect((await del("p1")).status).toBe(401);
    expect((await del("p1", parent)).status).toBe(403);
    const ok = await del("p1", admin);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect(prizeRow(db, "p1")).toBeUndefined();
  });

  it("成功：删奖品+照片行，并清空 shop/<id>/ 目录（含孤儿文件）", async () => {
    const db = setupDb("ra-admin-prize-delete");
    const admin = sessionCookieFor(ADMIN, true);
    const root = setupUploads();
    seedPrize(db, { id: "p1" });
    seedPrize(db, { id: "p2" });
    seedPhoto(db, "p1", "photo-a");
    seedPhoto(db, "p1", "photo-b");
    seedPhoto(db, "p2", "photo-c");
    const dir = path.join(root, "shop", "p1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "photo-a.jpg"), "a");
    writeFileSync(path.join(dir, "photo-b.jpg"), "b");
    writeFileSync(path.join(dir, "stray.tmp"), "stray");
    const otherDir = path.join(root, "shop", "p2");
    mkdirSync(otherDir, { recursive: true });
    writeFileSync(path.join(otherDir, "photo-c.jpg"), "c");

    const res = await del("p1", admin);
    expect(res.status).toBe(200);
    expect(prizeRow(db, "p1")).toBeUndefined();
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM prize_photos WHERE prize_id = 'p1'").get()
    ).toMatchObject({ n: 0 });
    expect(existsSync(dir)).toBe(false);
    // 其他奖品目录不受影响
    expect(existsSync(path.join(otherDir, "photo-c.jpg"))).toBe(true);
  });

  it("有兑换记录 409 has_redemptions，奖品/照片行与目录都保留", async () => {
    const db = setupDb("ra-admin-prize-delete");
    const admin = sessionCookieFor(ADMIN, true);
    const root = setupUploads();
    sessionCookieFor(PARENT);
    const account = findAccountByEmail(db, PARENT)!;
    seedPrize(db, { id: "p1" });
    seedPhoto(db, "p1", "photo-a");
    db.prepare(
      `INSERT INTO star_redemptions (id, account_id, prize_id, prize_name, stars)
       VALUES ('r1', ?, 'p1', '橡皮', 30)`
    ).run(account.id);
    const dir = path.join(root, "shop", "p1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "photo-a.jpg"), "a");

    const res = await del("p1", admin);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("has_redemptions");
    expect(prizeRow(db, "p1")).toBeTruthy();
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM prize_photos WHERE prize_id = 'p1'").get()
    ).toMatchObject({ n: 1 });
    expect(existsSync(path.join(dir, "photo-a.jpg"))).toBe(true);
  });

  it("奖品不存在 404 prize_not_found", async () => {
    setupDb("ra-admin-prize-delete");
    const admin = sessionCookieFor(ADMIN, true);
    const res = await del("missing", admin);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("prize_not_found");
  });
});
