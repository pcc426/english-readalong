// DELETE /api/admin/shop/prizes/[id]/photos/[photoId]（V0.5 票 05）：
// 权限矩阵、last_photo 409、删行+删文件、跨奖品 photoId 404、奖品/照片不存在 404。
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DELETE } from "./route";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

const ADMIN = "admin@test.com";
const PARENT = "parent@test.com";

const ctx = (id: string, photoId: string) => ({
  params: Promise.resolve({ id, photoId }),
});

function del(id: string, photoId: string, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return DELETE(
    new Request(`http://x/api/admin/shop/prizes/${id}/photos/${photoId}`, {
      method: "DELETE",
      headers,
    }),
    ctx(id, photoId)
  );
}

function seedPrize(db: Db, id: string): void {
  db.prepare(
    `INSERT INTO prizes (id, name, star_cost, stock, enabled)
     VALUES (?, '橡皮', 30, 5, 1)`
  ).run(id);
}

function seedPhoto(
  db: Db,
  prizeId: string,
  photoId: string,
  sort: number
): string {
  const rel = `shop/${prizeId}/${photoId}.jpg`;
  db.prepare(
    "INSERT INTO prize_photos (id, prize_id, path, sort) VALUES (?, ?, ?, ?)"
  ).run(photoId, prizeId, rel, sort);
  return rel;
}

function photoCount(db: Db, prizeId: string): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM prize_photos WHERE prize_id = ?")
      .get(prizeId) as { n: number }
  ).n;
}

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
  cleanups.length = 0;
  delete process.env.UPLOADS_DIR;
});

function setupUploads(): string {
  const root = mkdtempSync(path.join(tmpdir(), "ra-admin-shop-photo-del-"));
  process.env.UPLOADS_DIR = root;
  cleanups.push(root);
  return root;
}

function writePhoto(root: string, rel: string): void {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, "img");
}

describe("DELETE /api/admin/shop/prizes/[id]/photos/[photoId]", () => {
  it("权限矩阵：未登录 401、家庭账号 403、管理员 200", async () => {
    const db = setupDb("ra-admin-shop-photo-del");
    seedPrize(db, "p1");
    seedPhoto(db, "p1", "photo-a", 0);
    seedPhoto(db, "p1", "photo-b", 1);
    const parent = sessionCookieFor(PARENT);
    const admin = sessionCookieFor(ADMIN, true);

    expect((await del("p1", "photo-a")).status).toBe(401);
    expect((await del("p1", "photo-a", parent)).status).toBe(403);
    expect(photoCount(db, "p1")).toBe(2);

    const res = await del("p1", "photo-a", admin);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(photoCount(db, "p1")).toBe(1);
  });

  it("成功删行并删文件，其余照片保留", async () => {
    const db = setupDb("ra-admin-shop-photo-del");
    const root = setupUploads();
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, "p1");
    const a = seedPhoto(db, "p1", "photo-a", 0);
    const b = seedPhoto(db, "p1", "photo-b", 1);
    writePhoto(root, a);
    writePhoto(root, b);

    const res = await del("p1", "photo-a", admin);
    expect(res.status).toBe(200);
    expect(existsSync(path.join(root, a))).toBe(false);
    expect(existsSync(path.join(root, b))).toBe(true);
    expect(
      db.prepare("SELECT id FROM prize_photos WHERE id = 'photo-a'").get()
    ).toBeUndefined();
  });

  it("剩最后 1 张 → 409 last_photo，行与文件都保留", async () => {
    const db = setupDb("ra-admin-shop-photo-del");
    const root = setupUploads();
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, "p1");
    const a = seedPhoto(db, "p1", "photo-a", 0);
    writePhoto(root, a);

    const res = await del("p1", "photo-a", admin);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("last_photo");
    expect(photoCount(db, "p1")).toBe(1);
    expect(existsSync(path.join(root, a))).toBe(true);
  });

  it("跨奖品 photoId 一律 404 photo_not_found，不删他人照片", async () => {
    const db = setupDb("ra-admin-shop-photo-del");
    const root = setupUploads();
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, "p1");
    seedPrize(db, "p2");
    seedPhoto(db, "p1", "photo-a", 0);
    seedPhoto(db, "p1", "photo-b", 1);
    const foreign = seedPhoto(db, "p2", "photo-c", 0);
    writePhoto(root, foreign);

    const res = await del("p1", "photo-c", admin);
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("photo_not_found");
    expect(photoCount(db, "p2")).toBe(1);
    expect(existsSync(path.join(root, foreign))).toBe(true);
  });

  it("奖品不存在 404 prize_not_found；照片不存在 404 photo_not_found", async () => {
    const db = setupDb("ra-admin-shop-photo-del");
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, "p1");
    seedPhoto(db, "p1", "photo-a", 0);
    seedPhoto(db, "p1", "photo-b", 1);

    const noPrize = await del("missing", "photo-a", admin);
    expect(noPrize.status).toBe(404);
    expect((await noPrize.json()).error.code).toBe("prize_not_found");

    const noPhoto = await del("p1", "ghost", admin);
    expect(noPhoto.status).toBe(404);
    expect((await noPhoto.json()).error.code).toBe("photo_not_found");
  });
});
