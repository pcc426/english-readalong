// POST /api/admin/shop/prizes/[id]/photos（V0.5 票 05）：
// 权限矩阵、multipart 字段 file、落盘+写行（sort 追加）、3 张上限 409 photo_limit、
// 格式/大小/缺失/非表单 400、奖品缺失 404、规范化失败 500。
import { afterEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST } from "./route";
import { setImageNormalizer } from "@/lib/drafts/poster";
import { MAX_PRIZE_PHOTO_BYTES } from "@/lib/shop/photo";
import { sessionCookieFor, setupDb } from "@/lib/testing/auth-test-utils";

type Db = ReturnType<typeof setupDb>;

const ADMIN = "admin@test.com";
const PARENT = "parent@test.com";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function uploadRequest(
  id: string,
  cookie: string | undefined,
  options: { file?: File | null; rawBody?: string; contentType?: string } = {}
): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (options.rawBody !== undefined) {
    headers["content-type"] = options.contentType ?? "text/plain";
    return new Request(`http://x/api/admin/shop/prizes/${id}/photos`, {
      method: "POST",
      headers,
      body: options.rawBody,
    });
  }
  const form = new FormData();
  if (options.file) form.set("file", options.file);
  return new Request(`http://x/api/admin/shop/prizes/${id}/photos`, {
    method: "POST",
    headers,
    body: form,
  });
}

function imageFile(name = "photo.png", type = "image/png", bytes = 3): File {
  return new File([new Uint8Array(bytes).fill(1)], name, { type });
}

function seedPrize(db: Db, id: string): void {
  db.prepare(
    `INSERT INTO prizes (id, name, star_cost, stock, enabled)
     VALUES (?, '橡皮', 30, 5, 1)`
  ).run(id);
}

function seedPhoto(db: Db, prizeId: string, photoId: string, sort: number): void {
  db.prepare(
    "INSERT INTO prize_photos (id, prize_id, path, sort) VALUES (?, ?, ?, ?)"
  ).run(photoId, prizeId, `shop/${prizeId}/${photoId}.jpg`, sort);
}

function photoRows(db: Db, prizeId: string) {
  return db
    .prepare(
      "SELECT id, path, sort FROM prize_photos WHERE prize_id = ? ORDER BY sort"
    )
    .all(prizeId) as Array<{ id: string; path: string; sort: number }>;
}

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
  cleanups.length = 0;
  delete process.env.UPLOADS_DIR;
  setImageNormalizer(null);
});

function setupUploads(): string {
  const root = mkdtempSync(path.join(tmpdir(), "ra-admin-shop-photos-"));
  process.env.UPLOADS_DIR = root;
  cleanups.push(root);
  return root;
}

function fakeNormalizer(): void {
  setImageNormalizer(async (_input, out) => {
    writeFileSync(out, Buffer.from("normalized-jpeg"));
    return true;
  });
}

describe("POST /api/admin/shop/prizes/[id]/photos", () => {
  it("权限矩阵：未登录 401、家庭账号 403、管理员 201", async () => {
    const db = setupDb("ra-admin-shop-photos");
    setupUploads();
    fakeNormalizer();
    seedPrize(db, "p1");
    const parent = sessionCookieFor(PARENT);
    const admin = sessionCookieFor(ADMIN, true);

    const anonymous = await POST(uploadRequest("p1", undefined, { file: imageFile() }), ctx("p1"));
    expect(anonymous.status).toBe(401);

    const family = await POST(uploadRequest("p1", parent, { file: imageFile() }), ctx("p1"));
    expect(family.status).toBe(403);

    const res = await POST(uploadRequest("p1", admin, { file: imageFile() }), ctx("p1"));
    expect(res.status).toBe(201);
  });

  it("成功：规范化落盘 shop/<id>/<uuid>.jpg、写行 sort 追加、返回 id+URL", async () => {
    const db = setupDb("ra-admin-shop-photos");
    const root = setupUploads();
    fakeNormalizer();
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, "p1");

    const first = await POST(uploadRequest("p1", admin, { file: imageFile() }), ctx("p1"));
    expect(first.status).toBe(201);
    const firstBody = await first.json();
    expect(firstBody.photo).toMatchObject({ sort: 0 });
    expect(firstBody.photo.id).toBeTruthy();
    expect(firstBody.photo.url).toMatch(/^\/api\/media\/shop\/p1\/[0-9a-f-]+\.jpg$/);

    const rows = photoRows(db, "p1");
    expect(rows).toHaveLength(1);
    expect(path.basename(rows[0].path)).toBe(
      path.basename(firstBody.photo.url.split("/").pop()!)
    );
    expect(existsSync(path.join(root, rows[0].path))).toBe(true);
    // 目录里只有最终 jpg（原图暂存已清理）
    expect(readdirSync(path.dirname(path.join(root, rows[0].path)))).toEqual([
      path.basename(rows[0].path),
    ]);

    const second = await POST(uploadRequest("p1", admin, { file: imageFile("b.webp", "image/webp") }), ctx("p1"));
    expect(second.status).toBe(201);
    expect((await second.json()).photo.sort).toBe(1);
    expect(photoRows(db, "p1")).toHaveLength(2);
  });

  it("已有 3 张 → 409 photo_limit，不写第 4 行或文件", async () => {
    const db = setupDb("ra-admin-shop-photos");
    const root = setupUploads();
    fakeNormalizer();
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, "p1");
    for (let i = 0; i < 3; i += 1) seedPhoto(db, "p1", `photo-${i}`, i);

    const res = await POST(uploadRequest("p1", admin, { file: imageFile() }), ctx("p1"));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("photo_limit");
    expect(photoRows(db, "p1")).toHaveLength(3);
    expect(existsSync(path.join(root, "shop", "p1"))).toBe(false);
  });

  it("奖品不存在 → 404 prize_not_found（不落盘）", async () => {
    setupDb("ra-admin-shop-photos");
    const root = setupUploads();
    fakeNormalizer();
    const admin = sessionCookieFor(ADMIN, true);

    const res = await POST(uploadRequest("missing", admin, { file: imageFile() }), ctx("missing"));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("prize_not_found");
    expect(existsSync(path.join(root, "shop", "missing"))).toBe(false);
  });

  it("输入校验 400：缺 file、非表单、扩展名/类型不符、超过 2MB、空文件", async () => {
    const db = setupDb("ra-admin-shop-photos");
    setupUploads();
    fakeNormalizer();
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, "p1");

    const missing = await POST(uploadRequest("p1", admin), ctx("p1"));
    expect(missing.status).toBe(400);
    expect((await missing.json()).error.code).toBe("MISSING_FILE");

    const notForm = await POST(
      uploadRequest("p1", admin, { rawBody: "plain text", contentType: "text/plain" }),
      ctx("p1")
    );
    expect(notForm.status).toBe(400);
    expect((await notForm.json()).error.code).toBe("INVALID_FORM");

    for (const [file, code] of [
      [imageFile("a.gif", "image/gif"), "UNSUPPORTED_FORMAT"],
      [imageFile("a.jpg", "image/png"), "UNSUPPORTED_FORMAT"],
      [imageFile("a.jpg", "image/jpeg", MAX_PRIZE_PHOTO_BYTES + 1), "TOO_LARGE"],
    ] as const) {
      const res = await POST(uploadRequest("p1", admin, { file }), ctx("p1"));
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe(code);
    }

    const empty = await POST(
      uploadRequest("p1", admin, {
        file: new File([], "a.png", { type: "image/png" }),
      }),
      ctx("p1")
    );
    expect(empty.status).toBe(400);
    expect((await empty.json()).error.code).toBe("MISSING_FILE");
    expect(photoRows(db, "p1")).toHaveLength(0);
  });

  it("规范化失败 → 500 PHOTO_PROCESS_FAILED，不写行不残留文件", async () => {
    const db = setupDb("ra-admin-shop-photos");
    const root = setupUploads();
    setImageNormalizer(async () => false);
    const admin = sessionCookieFor(ADMIN, true);
    seedPrize(db, "p1");

    const res = await POST(uploadRequest("p1", admin, { file: imageFile() }), ctx("p1"));
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("PHOTO_PROCESS_FAILED");
    expect(photoRows(db, "p1")).toHaveLength(0);
    const dir = path.join(root, "shop", "p1");
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });
});
