// 星星商城奖品照片（V0.5 票 03）纯单测：
// 格式/大小校验、ffmpeg 规范化缝（注入假实现，测试机不需要 ffmpeg）、
// 幂等删除；UPLOADS_DIR 每次指向临时目录。
import { afterEach, describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setImageNormalizer } from "@/lib/drafts/poster";
import {
  MAX_PRIZE_PHOTO_BYTES,
  checkPrizePhotoUpload,
  clearPrizePhotoDir,
  deletePrizePhotoFile,
  parseShopPhotoRelPath,
  savePrizePhoto,
  shopPhotoAbsPath,
  shopPhotoRelPath,
} from "./photo";

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
  cleanups.length = 0;
  delete process.env.UPLOADS_DIR;
  setImageNormalizer(null);
});

function setupUploads(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
  process.env.UPLOADS_DIR = root;
  cleanups.push(root);
  return root;
}

function photoFile(bytes: number[] = [1, 2, 3], name = "photo.png"): File {
  return new File([new Uint8Array(bytes)], name, { type: "image/png" });
}

describe("checkPrizePhotoUpload", () => {
  const under2MB = 1024;

  it("jpg/jpeg/png/webp + 匹配 content-type 才通过（扩展名大小写不敏感）", () => {
    expect(checkPrizePhotoUpload("a.jpg", "image/jpeg", under2MB)).toEqual({
      ok: true,
      ext: "jpg",
    });
    expect(checkPrizePhotoUpload("a.JPEG", "image/jpeg", under2MB)).toEqual({
      ok: true,
      ext: "jpeg",
    });
    expect(checkPrizePhotoUpload("a.PNG", "image/png", under2MB)).toEqual({
      ok: true,
      ext: "png",
    });
    expect(checkPrizePhotoUpload("a.webp", "image/webp", under2MB)).toEqual({
      ok: true,
      ext: "webp",
    });
  });

  it("扩展名不在白名单（gif/heic/无扩展名）→ extension", () => {
    for (const name of ["a.gif", "a.heic", "a", "a.jpg.exe"]) {
      expect(checkPrizePhotoUpload(name, "image/jpeg", under2MB)).toEqual({
        ok: false,
        reason: "extension",
      });
    }
  });

  it("扩展名与 content-type 不符 → contentType（带参数也按主类型比较）", () => {
    expect(checkPrizePhotoUpload("a.jpg", "image/png", under2MB)).toEqual({
      ok: false,
      reason: "contentType",
    });
    expect(checkPrizePhotoUpload("a.jpg", null, under2MB)).toEqual({
      ok: false,
      reason: "contentType",
    });
    expect(
      checkPrizePhotoUpload("a.jpg", "image/jpeg; charset=binary", under2MB)
    ).toEqual({ ok: true, ext: "jpg" });
  });

  it("2MB 边界：恰好 2MB 放行，2MB+1 拒绝；空文件也拒绝", () => {
    expect(MAX_PRIZE_PHOTO_BYTES).toBe(2 * 1024 * 1024);
    expect(
      checkPrizePhotoUpload("a.jpg", "image/jpeg", MAX_PRIZE_PHOTO_BYTES)
    ).toEqual({ ok: true, ext: "jpg" });
    expect(
      checkPrizePhotoUpload("a.jpg", "image/jpeg", MAX_PRIZE_PHOTO_BYTES + 1)
    ).toEqual({ ok: false, reason: "size" });
    expect(checkPrizePhotoUpload("a.jpg", "image/jpeg", 0)).toEqual({
      ok: false,
      reason: "size",
    });
    expect(checkPrizePhotoUpload("a.jpg", "image/jpeg", -5)).toEqual({
      ok: false,
      reason: "size",
    });
  });
});

describe("savePrizePhoto", () => {
  it("规范化成 shop/<prizeId>/<uuid>.jpg 落盘，原图暂存清理", async () => {
    const root = setupUploads("ra-shop-photo");
    let sawInput = "";
    let sawOutput = "";
    const rel = await savePrizePhoto("prize-1", photoFile(), "png", {
      normalizeImage: async (input, out) => {
        sawInput = input;
        sawOutput = out;
        // 输入（原图）此时必须已写盘，ffmpeg 才能读
        expect(existsSync(input)).toBe(true);
        writeFileSync(out, Buffer.from("normalized-jpeg"));
        return true;
      },
    });

    expect(rel).toMatch(/^shop\/prize-1\/[0-9a-f-]+\.jpg$/);
    expect(rel).not.toBeNull();
    expect(path.dirname(sawInput)).toBe(path.join(root, "shop", "prize-1"));
    expect(sawOutput).toBe(path.join(root, "shop", "prize-1", path.basename(rel!)));
    expect(existsSync(shopPhotoAbsPath(rel!))).toBe(true);
    // 原图暂存与半成品都不残留，目录里只剩最终 jpg
    const dir = path.join(root, "shop", "prize-1");
    expect(readdirSync(dir)).toEqual([path.basename(rel!)]);
  });

  it("规范化失败（ffmpeg 返回 false）→ null，不残留输入/输出", async () => {
    const root = setupUploads("ra-shop-photo-fail");
    const rel = await savePrizePhoto("prize-1", photoFile(), "png", {
      normalizeImage: async () => false,
    });
    expect(rel).toBeNull();
    expect(readdirSync(path.join(root, "shop", "prize-1"))).toEqual([]);
  });

  it("ffmpeg 缺失（ENOENT 抛出）→ null 不抛错（与封面链路同策略）", async () => {
    setupUploads("ra-shop-photo-enoent");
    const rel = await savePrizePhoto("prize-1", photoFile(), "png", {
      normalizeImage: async () => {
        const err = new Error("spawn ffmpeg ENOENT") as NodeJS.ErrnoException;
        err.code = "ENOENT";
        throw err;
      },
    });
    expect(rel).toBeNull();
  });

  it("默认走共享 image normalizer 缝：setImageNormalizer 注入、null 恢复", async () => {
    setupUploads("ra-shop-photo-seam");
    let called = 0;
    setImageNormalizer(async (_input, out) => {
      called += 1;
      writeFileSync(out, Buffer.from("seam"));
      return true;
    });
    const rel = await savePrizePhoto("prize-1", photoFile(), "png");
    expect(rel).not.toBeNull();
    expect(called).toBe(1);
    setImageNormalizer(null);
  });

  it("非法 prizeId / 非白名单扩展名：拒绝且不调规范化、不写盘", async () => {
    const root = setupUploads("ra-shop-photo-invalid");
    let called = 0;
    const seams = {
      normalizeImage: async () => {
        called += 1;
        return true;
      },
    };
    expect(await savePrizePhoto("../evil", photoFile(), "png", seams)).toBeNull();
    expect(await savePrizePhoto("prize-1", photoFile(), "gif", seams)).toBeNull();
    expect(await savePrizePhoto("prize-1", photoFile(), "../png", seams)).toBeNull();
    expect(called).toBe(0);
    expect(existsSync(path.join(root, "shop"))).toBe(false);
  });
});

describe("deletePrizePhotoFile", () => {
  it("删掉指定单图，其余照片保留；重复删与不存在都不抛（幂等）", () => {
    const root = setupUploads("ra-shop-del");
    const dir = path.join(root, "shop", "prize-1");
    mkdirSync(dir, { recursive: true });
    const a = shopPhotoRelPath("prize-1", "a.jpg");
    const b = shopPhotoRelPath("prize-1", "b.jpg");
    writeFileSync(shopPhotoAbsPath(a), Buffer.from("a"));
    writeFileSync(shopPhotoAbsPath(b), Buffer.from("b"));

    deletePrizePhotoFile(a);
    expect(existsSync(shopPhotoAbsPath(a))).toBe(false);
    expect(existsSync(shopPhotoAbsPath(b))).toBe(true);
    expect(() => deletePrizePhotoFile(a)).not.toThrow();
    expect(() => deletePrizePhotoFile(shopPhotoRelPath("prize-1", "ghost.jpg"))).not.toThrow();
  });

  it("shop/ 之外的路径与穿越路径一律忽略", () => {
    const root = setupUploads("ra-shop-del-safe");
    const privateDir = path.join(root, "acct");
    mkdirSync(privateDir, { recursive: true });
    writeFileSync(path.join(privateDir, "clip.mp4"), Buffer.from("x"));

    deletePrizePhotoFile("acct/clip.mp4");
    deletePrizePhotoFile("shop/../acct/clip.mp4");
    deletePrizePhotoFile("shop/prize-1/../../acct/clip.mp4");
    expect(existsSync(path.join(privateDir, "clip.mp4"))).toBe(true);
  });
});

describe("clearPrizePhotoDir", () => {
  it("递归清空该奖品目录，不影响其他奖品；重复调用不抛（幂等）", () => {
    const root = setupUploads("ra-shop-clear");
    const p1 = path.join(root, "shop", "prize-1");
    const p2 = path.join(root, "shop", "prize-2");
    mkdirSync(p1, { recursive: true });
    mkdirSync(p2, { recursive: true });
    writeFileSync(path.join(p1, "a.jpg"), Buffer.from("a"));
    writeFileSync(path.join(p1, "b.jpg"), Buffer.from("b"));
    writeFileSync(path.join(p2, "c.jpg"), Buffer.from("c"));

    clearPrizePhotoDir("prize-1");
    expect(existsSync(p1)).toBe(false);
    expect(existsSync(path.join(p2, "c.jpg"))).toBe(true);
    expect(() => clearPrizePhotoDir("prize-1")).not.toThrow();
    expect(() => clearPrizePhotoDir("prize-never-existed")).not.toThrow();
  });

  it("非法 prizeId 不会越界删除", () => {
    const root = setupUploads("ra-shop-clear-safe");
    const privateDir = path.join(root, "acct");
    mkdirSync(privateDir, { recursive: true });
    writeFileSync(path.join(privateDir, "clip.mp4"), Buffer.from("x"));

    clearPrizePhotoDir("../acct");
    clearPrizePhotoDir("..");
    expect(existsSync(path.join(privateDir, "clip.mp4"))).toBe(true);
  });
});

describe("parseShopPhotoRelPath", () => {
  it("合法 shop 路径逐段校验后返回规范化相对路径", () => {
    expect(parseShopPhotoRelPath(["shop", "prize-1", "a.jpg"])).toBe(
      "shop/prize-1/a.jpg"
    );
    expect(parseShopPhotoRelPath(["shop", "p", "sub", "a.jpg"])).toBe(
      "shop/p/sub/a.jpg"
    );
  });

  it("拒绝穿越、点段、空段、非法字符与非 shop 前缀", () => {
    for (const segments of [
      ["shop"],
      ["shop", "..", "a.jpg"],
      ["shop", ".", "a.jpg"],
      ["shop", "prize-1", ".."],
      ["shop", "prize-1", "../../etc/passwd"],
      ["shop", "prize 1", "a.jpg"],
      ["shop", "prize-1", "a b.jpg"],
      ["shop", "prize-1", ""],
      ["other", "prize-1", "a.jpg"],
    ]) {
      expect(parseShopPhotoRelPath(segments)).toBeNull();
    }
  });
});
