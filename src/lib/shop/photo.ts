// 星星商城奖品照片（V0.5 票 03）：上传校验、ffmpeg 规范化为 JPEG、幂等清理。
// 契约（spec 第五节）：
// - 输入 JPG/PNG/WebP，扩展名 + content-type 双查，单张 ≤2MB
//   （比封面 MAX_POSTER_UPLOAD_BYTES=10MB 更严，刻意用独立常量，不复用封面口径）；
// - 复用 drafts/poster.ts 的 ImageNormalizer 缝：宽 ≤720、-q:v 4 的 JPEG；
//   PNG/WebP 透明区域由 ffmpeg 转 JPEG 时合成到黑底（与封面规范化一致）；
// - 落盘 <uploads>/shop/<prizeId>/<uuid>.jpg，uploads 根经 UPLOADS_DIR 解析
//   （videoAbsPath 与 poster 同一套）；
// - ffmpeg 缺失/失败时与封面链路同一策略：缝内吞错、规范化返回 false（不向外抛），
//   本模块再转成 null 返回。调用方按「图片处理失败」拒绝本次上传，进程不崩。
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getImageNormalizer, type ImageNormalizer } from "../drafts/poster";
import { videoAbsPath } from "../drafts/storage";

/** 单张奖品图上限（spec：≤2MB；与封面 10MB 是两个口径，勿合并） */
export const MAX_PRIZE_PHOTO_BYTES = 2 * 1024 * 1024;

/** 格式白名单：扩展名与 content-type 双查（与封面同一策略） */
const PRIZE_PHOTO_TYPES: Record<string, readonly string[]> = {
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
  webp: ["image/webp"],
};

export type PrizePhotoCheck =
  | { ok: true; ext: string }
  | { ok: false; reason: "extension" | "contentType" | "size" };

/**
 * 上传校验：扩展名 → content-type → 文件大小，依次给最明确的拒绝原因。
 * 大小边界按 ≤2MB：恰好 2MB 放行，2MB+1 拒绝；0 字节同样按 size 拒绝。
 */
export function checkPrizePhotoUpload(
  fileName: string,
  contentType: string | null,
  size: number
): PrizePhotoCheck {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  const allowed = PRIZE_PHOTO_TYPES[ext];
  if (!allowed) return { ok: false, reason: "extension" };
  const mainType = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (!allowed.includes(mainType)) return { ok: false, reason: "contentType" };
  if (!Number.isFinite(size) || size <= 0 || size > MAX_PRIZE_PHOTO_BYTES) {
    return { ok: false, reason: "size" };
  }
  return { ok: true, ext };
}

/** 单段路径白名单（与 drafts/storage.ts 的媒体段同一规则）：
 * 首字符必须是字母数字，"."、".."、"/"、反斜杠天然被拒。 */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function isSafePrizeId(prizeId: string): boolean {
  return SAFE_SEGMENT.test(prizeId);
}

/** 奖品照片目录的相对路径：shop/<prizeId>（相对 uploads 根，恒为正斜杠） */
export function shopPhotoDirRelPath(prizeId: string): string {
  return `shop/${prizeId}`;
}

/** 奖品照片的相对路径：shop/<prizeId>/<fileName>（写入 prize_photos.path 的形状） */
export function shopPhotoRelPath(prizeId: string, fileName: string): string {
  return `${shopPhotoDirRelPath(prizeId)}/${fileName}`;
}

/** 相对 uploads 根的路径 → 磁盘绝对路径（UPLOADS_DIR 与 poster 同一解析） */
export function shopPhotoAbsPath(relPath: string): string {
  return videoAbsPath(relPath);
}

/**
 * 校验媒体路由/库内的 shop/ 路径：逐段过白名单后再 posix normalize，
 * 结果必须仍以 shop/ 开头（"shop/../etc/passwd" 这类穿越 normalize 后就会掉出前缀）。
 * 非法返回 null；合法返回规范化后的相对路径。
 */
export function parseShopPhotoRelPath(
  segments: readonly string[]
): string | null {
  if (segments.length < 2 || segments[0] !== "shop") return null;
  if (!segments.every((s) => typeof s === "string" && SAFE_SEGMENT.test(s))) {
    return null;
  }
  const rel = path.posix.normalize(segments.join("/"));
  if (!rel.startsWith("shop/")) return null;
  if (rel.split("/").some((s) => s === "" || s === "." || s === "..")) {
    return null;
  }
  return rel;
}

export interface PrizePhotoSeams {
  /** 规范化缝：测试注入假实现；默认走 drafts/poster 的共享 image normalizer */
  normalizeImage?: ImageNormalizer;
}

/**
 * 上传图规范化并落盘：原图先写同目录暂存 <uuid>.upload.<ext>（ffmpeg 读文件），
 * 规范化为 <uuid>.jpg 后删原图，返回 prize_photos.path 用的相对路径。
 *
 * 失败（ffmpeg 缺失/ENOENT、超时、磁盘错误、非法 prizeId/ext）一律返回 null：
 * 不抛错、不残留原图或半成品，与封面链路「吞错不炸主流程」的策略一致。
 */
export async function savePrizePhoto(
  prizeId: string,
  file: File,
  ext: string,
  seams: PrizePhotoSeams = {}
): Promise<string | null> {
  if (!isSafePrizeId(prizeId)) return null;
  const normalizedExt = ext.toLowerCase();
  if (!PRIZE_PHOTO_TYPES[normalizedExt]) return null;

  const normalize = seams.normalizeImage ?? getImageNormalizer();
  const id = randomUUID();
  const srcRel = shopPhotoRelPath(prizeId, `${id}.upload.${normalizedExt}`);
  const outRel = shopPhotoRelPath(prizeId, `${id}.jpg`);
  const srcAbs = shopPhotoAbsPath(srcRel);
  const outAbs = shopPhotoAbsPath(outRel);

  let ok = false;
  try {
    mkdirSync(path.dirname(outAbs), { recursive: true });
    writeFileSync(srcAbs, Buffer.from(await file.arrayBuffer()));
    ok = await normalize(srcAbs, outAbs);
    return ok ? outRel : null;
  } catch {
    return null;
  } finally {
    rmSync(srcAbs, { force: true });
    // 成功时 outAbs 就是产物；只有失败才清理可能的半成品
    if (!ok) rmSync(outAbs, { force: true });
  }
}

/**
 * 删除单张照片（票 05 删图/删奖品调用）：只接受 shop/ 下、无穿越的路径；
 * 非法路径静默忽略，文件不存在也不报错——重复调用安全（幂等）。
 */
export function deletePrizePhotoFile(relPath: string): void {
  if (typeof relPath !== "string") return;
  const normalized = parseShopPhotoRelPath(relPath.split("/"));
  if (!normalized) return;
  rmSync(shopPhotoAbsPath(normalized), { force: true });
}

/**
 * 清空奖品整个照片目录（票 05 删奖品调用）：shop/<prizeId>/ 递归删除；
 * 目录不存在、非法 prizeId 都不报错（幂等）。
 */
export function clearPrizePhotoDir(prizeId: string): void {
  if (!isSafePrizeId(prizeId)) return;
  rmSync(shopPhotoAbsPath(shopPhotoDirRelPath(prizeId)), {
    recursive: true,
    force: true,
  });
}
