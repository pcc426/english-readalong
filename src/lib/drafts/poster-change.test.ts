// 换封面领域逻辑（V0.4.4）：候选抽帧（含两帧去重）、上传图规范化暂存、
// 选中候选提交覆盖、暂存清理。ffmpeg 全部注入假实现，测试环境不需要 ffmpeg。
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupDb } from "@/lib/testing/auth-test-utils";
import { createDraft, completeTranscription, getDraft, setDraftVideo } from "./repo";
import {
  applyPosterCandidate,
  checkPosterUploadFormat,
  clearPosterCandidates,
  deleteDraftPosterFiles,
  extractPosterCandidates,
  stagePosterUpload,
} from "./poster-change";
import { posterCandidateRelPathFor, posterRelPathFor } from "./poster";

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
  cleanups.length = 0;
  delete process.env.UPLOADS_DIR;
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(dir);
  return dir;
}

/** 临时库 + 一个带视频文件的 proofreading 草稿；返回库、草稿 id、账号 id */
function seedDraft(prefix: string) {
  const root = tempDir(`ra-${prefix}-uploads`);
  process.env.UPLOADS_DIR = root;
  const db = setupDb(`ra-${prefix}`);
  db.prepare(
    "INSERT INTO accounts (id, email, password_hash, is_admin) VALUES ('acct', ?, 'x', 0)"
  ).run(`${prefix}@t.com`);
  const draft = createDraft(db, { accountId: "acct", title: "t" });
  setDraftVideo(db, draft.id, "acct/v.mp4");
  completeTranscription(db, draft.id, [
    { text: "Hi", startMs: 0, endMs: 1000 },
  ]);
  const abs = path.join(root, "acct", "v.mp4");
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, Buffer.from("video"));
  return { db, draftId: draft.id, root };
}

describe("checkPosterUploadFormat", () => {
  it("jpg/jpeg/png/webp 且 content-type 匹配才通过", () => {
    expect(checkPosterUploadFormat("a.jpg", "image/jpeg")).toEqual({ ok: true, ext: "jpg" });
    expect(checkPosterUploadFormat("a.PNG", "image/png")).toEqual({ ok: true, ext: "png" });
    expect(checkPosterUploadFormat("a.webp", "image/webp")).toEqual({ ok: true, ext: "webp" });
  });

  it("扩展名或 content-type 不符即拒绝", () => {
    expect(checkPosterUploadFormat("a.heic", "image/heic")).toEqual({
      ok: false,
      reason: "extension",
    });
    expect(checkPosterUploadFormat("a.jpg", "image/png")).toEqual({
      ok: false,
      reason: "contentType",
    });
  });
});

describe("extractPosterCandidates", () => {
  it("抽 5s / 10s 两帧，返回暂存相对路径", async () => {
    const { db, draftId } = seedDraft("frames");
    const draft = getDraft(db, draftId)!;
    const candidates = await extractPosterCandidates(draft, {
      extractFrame: async (_v, out, seconds) => {
        writeFileSync(out, Buffer.from(`frame-${seconds}`));
        return true;
      },
    });
    expect(candidates.frame05).toBe(posterCandidateRelPathFor(draft.videoPath, "frame-05"));
    expect(candidates.frame10).toBe(posterCandidateRelPathFor(draft.videoPath, "frame-10"));
    expect(readFileSync(path.join(process.env.UPLOADS_DIR!, candidates.frame05!)).toString()).toBe(
      "frame-5"
    );
    expect(readFileSync(path.join(process.env.UPLOADS_DIR!, candidates.frame10!)).toString()).toBe(
      "frame-10"
    );
  });

  it("两帧内容相同（视频太短都回退尾帧）只保留一张", async () => {
    const { db, draftId } = seedDraft("dedupe");
    const draft = getDraft(db, draftId)!;
    const candidates = await extractPosterCandidates(draft, {
      extractFrame: async (_v, out) => {
        writeFileSync(out, Buffer.from("last-frame"));
        return true;
      },
    });
    expect(candidates.frame05).not.toBeNull();
    expect(candidates.frame10).toBeNull();
  });

  it("视频文件不存在：两项都为 null", async () => {
    const { db, draftId, root } = seedDraft("novideo");
    rmSync(path.join(root, "acct", "v.mp4"));
    const draft = getDraft(db, draftId)!;
    const candidates = await extractPosterCandidates(draft, {
      extractFrame: async () => true,
    });
    expect(candidates).toEqual({ frame05: null, frame10: null });
  });
});

describe("stagePosterUpload", () => {
  it("原图写入后规范化成 JPEG 暂存，原图清理", async () => {
    const { db, draftId, root } = seedDraft("upload");
    const draft = getDraft(db, draftId)!;
    const file = new File([new Uint8Array([1, 2, 3])], "cover.png", { type: "image/png" });
    let sawInput = "";
    const rel = await stagePosterUpload(draft, file, "png", {
      normalizeImage: async (input, out) => {
        sawInput = input;
        writeFileSync(out, Buffer.from("normalized"));
        return true;
      },
    });
    expect(rel).toBe(posterCandidateRelPathFor(draft.videoPath, "upload"));
    expect(existsSync(sawInput)).toBe(false);
    expect(readFileSync(path.join(root, rel!)).toString()).toBe("normalized");
  });

  it("规范化失败返回 null，原图仍清理", async () => {
    const { db, draftId } = seedDraft("uploadfail");
    const draft = getDraft(db, draftId)!;
    const file = new File([new Uint8Array([1])], "cover.jpg", { type: "image/jpeg" });
    const rel = await stagePosterUpload(draft, file, "jpg", {
      normalizeImage: async () => false,
    });
    expect(rel).toBeNull();
  });
});

describe("applyPosterCandidate / 清理", () => {
  it("选中帧复制覆盖最终封面，写库并清掉全部候选", () => {
    const { db, draftId, root } = seedDraft("apply");
    const draft = getDraft(db, draftId)!;
    const frameRel = posterCandidateRelPathFor(draft.videoPath, "frame-05");
    const uploadRel = posterCandidateRelPathFor(draft.videoPath, "upload");
    writeFileSync(path.join(root, frameRel), Buffer.from("chosen"));
    writeFileSync(path.join(root, uploadRel), Buffer.from("other"));

    const finalRel = applyPosterCandidate(db, draft, "frame-05");

    expect(finalRel).toBe(posterRelPathFor(draft.videoPath));
    expect(readFileSync(path.join(root, finalRel!)).toString()).toBe("chosen");
    expect(getDraft(db, draftId)!.posterPath).toBe(finalRel);
    expect(existsSync(path.join(root, frameRel))).toBe(false);
    expect(existsSync(path.join(root, uploadRel))).toBe(false);
  });

  it("候选不存在返回 null，不写库", () => {
    const { db, draftId } = seedDraft("missing");
    const draft = getDraft(db, draftId)!;
    expect(applyPosterCandidate(db, draft, "upload")).toBeNull();
    expect(getDraft(db, draftId)!.posterPath).toBeNull();
  });

  it("clearPosterCandidates / deleteDraftPosterFiles 删候选与最终封面", () => {
    const { db, draftId, root } = seedDraft("cleanup");
    const draft = getDraft(db, draftId)!;
    const frameRel = posterCandidateRelPathFor(draft.videoPath, "frame-10");
    const finalRel = posterRelPathFor(draft.videoPath);
    writeFileSync(path.join(root, frameRel), Buffer.from("x"));
    writeFileSync(path.join(root, finalRel), Buffer.from("y"));

    clearPosterCandidates(draft);
    expect(existsSync(path.join(root, frameRel))).toBe(false);
    expect(existsSync(path.join(root, finalRel))).toBe(true);

    deleteDraftPosterFiles(draft);
    expect(existsSync(path.join(root, finalRel))).toBe(false);
  });
});
