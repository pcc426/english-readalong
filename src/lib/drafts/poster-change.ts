// 换封面（V0.4.4）：候选帧抽取、上传图规范化、选中候选提交覆盖。
// 契约（spec）：封面路径恒为 <accountId>/<uuid>.poster.jpg，原地覆盖，
// 内容包不改写；候选文件只是同目录暂存，选中哪个就复制覆盖到最终封面。
// ffmpeg 缝全部可注入（与 poster.ts 同风格）：测试与无 ffmpeg 环境不阻断。
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Db } from "../db";
import { setDraftPoster, type Draft } from "./repo";
import { uploadVideoExists, videoAbsPath } from "./storage";
import {
  getFrameExtractor,
  getImageNormalizer,
  posterCandidateRelPathFor,
  posterRelPathFor,
  posterUploadSourceRelPathFor,
  type FrameExtractor,
  type ImageNormalizer,
  type PosterCandidateTag,
} from "./poster";

/** 换封面候选：抽帧失败的项为 null（列表/弹框对缺失容忍） */
export interface PosterCandidates {
  frame05: string | null;
  frame10: string | null;
}

export interface PosterChangeSeams {
  extractFrame?: FrameExtractor;
  normalizeImage?: ImageNormalizer;
}

/** 候选文件的两个时间点（秒）与提交来源的映射 */
export const CANDIDATE_TAGS: readonly PosterCandidateTag[] = [
  "frame-05",
  "frame-10",
  "upload",
];

const FRAME_SECONDS: Array<{ tag: PosterCandidateTag; seconds: number }> = [
  { tag: "frame-05", seconds: 5 },
  { tag: "frame-10", seconds: 10 },
];

/**
 * 现抽 0:05 / 0:10 两帧到暂存路径。视频文件缺失或抽帧失败对应项为 null；
 * 两帧内容完全相同（视频不足 5 秒时两次都回退到尾帧）只保留第一张。
 */
export async function extractPosterCandidates(
  draft: Draft,
  seams: PosterChangeSeams = {}
): Promise<PosterCandidates> {
  const result: PosterCandidates = { frame05: null, frame10: null };
  if (!draft.videoPath || !uploadVideoExists(draft.videoPath)) return result;
  const extract = seams.extractFrame ?? getFrameExtractor();
  const videoAbs = videoAbsPath(draft.videoPath);

  for (const { tag, seconds } of FRAME_SECONDS) {
    const rel = posterCandidateRelPathFor(draft.videoPath, tag);
    const ok = await extract(videoAbs, videoAbsPath(rel), seconds);
    if (!ok) continue;
    if (tag === "frame-05") result.frame05 = rel;
    else result.frame10 = rel;
  }

  // 两帧相同只显示一张（视频短于 10 秒时 10s 帧回退到尾帧，可能与 5s 帧重合）
  if (result.frame05 && result.frame10 && sameFile(result.frame05, result.frame10)) {
    rmSync(videoAbsPath(result.frame10), { force: true });
    result.frame10 = null;
  }
  return result;
}

function sameFile(relA: string, relB: string): boolean {
  try {
    return readFileSync(videoAbsPath(relA)).equals(readFileSync(videoAbsPath(relB)));
  } catch {
    return false;
  }
}

/** 上传图大小上限（spec：单张 ≤ 10MB） */
export const MAX_POSTER_UPLOAD_BYTES = 10 * 1024 * 1024;

/** 上传图格式白名单：扩展名与 content-type 双查（与视频上传同一策略） */
const POSTER_UPLOAD_TYPES: Record<string, readonly string[]> = {
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
  webp: ["image/webp"],
};

export type PosterUploadFormatCheck =
  | { ok: true; ext: string }
  | { ok: false; reason: "extension" | "contentType" };

export function checkPosterUploadFormat(
  fileName: string,
  contentType: string | null
): PosterUploadFormatCheck {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  const allowed = POSTER_UPLOAD_TYPES[ext];
  if (!allowed) return { ok: false, reason: "extension" };
  const mainType = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (!allowed.includes(mainType)) return { ok: false, reason: "contentType" };
  return { ok: true, ext };
}

/**
 * 上传图落暂存：原图先写盘（ffmpeg 读文件），再规范化为宽 ≤720 的 JPEG 暂存，
 * 成功与否都清掉原图。规范化失败返回 null（调用方报「图片处理失败」）。
 */
export async function stagePosterUpload(
  draft: Draft,
  file: File,
  ext: string,
  seams: PosterChangeSeams = {}
): Promise<string | null> {
  const normalize = seams.normalizeImage ?? getImageNormalizer();
  const srcRel = posterUploadSourceRelPathFor(draft.videoPath, ext);
  const outRel = posterCandidateRelPathFor(draft.videoPath, "upload");
  const srcAbs = videoAbsPath(srcRel);
  const outAbs = videoAbsPath(outRel);
  try {
    mkdirSync(path.dirname(srcAbs), { recursive: true });
    writeFileSync(srcAbs, Buffer.from(await file.arrayBuffer()));
    const ok = await normalize(srcAbs, outAbs);
    return ok ? outRel : null;
  } catch {
    return null;
  } finally {
    rmSync(srcAbs, { force: true });
  }
}

/**
 * 提交选中的候选：复制覆盖最终封面 <uuid>.poster.jpg（路径不变），
 * 写 poster_path；随后清掉全部暂存候选。候选文件不存在返回 null（例如
 * 弹框开太久、上传暂存已丢失），不写库。
 */
export function applyPosterCandidate(
  db: Db,
  draft: Draft,
  source: PosterCandidateTag
): string | null {
  if (!draft.videoPath) return null;
  const sourceRel = posterCandidateRelPathFor(draft.videoPath, source);
  const sourceAbs = videoAbsPath(sourceRel);
  const finalRel = posterRelPathFor(draft.videoPath);
  try {
    copyFileSync(sourceAbs, videoAbsPath(finalRel));
  } catch {
    return null;
  }
  setDraftPoster(db, draft.id, finalRel);
  clearPosterCandidates(draft);
  return finalRel;
}

/** 清掉所有换封面暂存候选（原封面与视频不动；文件不存在不算错） */
export function clearPosterCandidates(draft: Draft): void {
  if (!draft.videoPath) return;
  for (const tag of CANDIDATE_TAGS) {
    rmSync(videoAbsPath(posterCandidateRelPathFor(draft.videoPath, tag)), {
      force: true,
    });
  }
}

/** 删草稿时一并清理封面与暂存候选（V0.4.4：与视频文件同一处一致性清理） */
export function deleteDraftPosterFiles(draft: Draft): void {
  if (!draft.videoPath) return;
  rmSync(videoAbsPath(posterRelPathFor(draft.videoPath)), { force: true });
  clearPosterCandidates(draft);
}
