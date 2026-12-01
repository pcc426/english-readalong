// 换封面三端点（V0.4.4）权限与行为矩阵：
//   GET  /api/drafts/[id]/poster-options   现抽 0:05 / 0:10 候选并返回当前封面 URL
//   POST /api/drafts/[id]/poster-upload    上传图暂存（格式/大小校验）
//   POST /api/drafts/[id]/poster           { source } 提交选中候选
// 未登录 401；他人/不存在 404；非 proofreading 409；参数非法 400/415/413。
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { GET } from "./poster-options/route";
import { POST as uploadPoster } from "./poster-upload/route";
import { POST as commitPoster } from "./poster/route";
import { dbPath, openDb } from "@/lib/db";
import { createAccount } from "@/lib/auth/accounts";
import { setupDb, sessionCookieFor } from "@/lib/testing/auth-test-utils";
import { completeTranscription, createDraft, getDraft, setDraftVideo } from "@/lib/drafts/repo";
import {
  posterCandidateRelPathFor,
  posterRelPathFor,
  setFrameExtractor,
  setImageNormalizer,
} from "@/lib/drafts/poster";

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true });
  cleanups.length = 0;
  delete process.env.UPLOADS_DIR;
  setFrameExtractor(null);
  setImageNormalizer(null);
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(dir);
  return dir;
}

/** 临时库 + 登录家长 + 一个带真实（假内容）视频文件的 proofreading 草稿 */
function seed(prefix: string) {
  const root = tempDir(`ra-${prefix}-uploads`);
  process.env.UPLOADS_DIR = root;
  setupDb(`ra-${prefix}`);
  const cookie = sessionCookieFor("parent@test.com");
  const db = openDb(dbPath());
  const accountId = (
    db.prepare("SELECT id FROM accounts WHERE email = 'parent@test.com'").get() as {
      id: string;
    }
  ).id;
  const draft = createDraft(db, { accountId, title: "换封面测试" });
  setDraftVideo(db, draft.id, `${accountId}/v.mp4`);
  completeTranscription(db, draft.id, [{ text: "Hi", startMs: 0, endMs: 900 }]);
  const abs = path.join(root, accountId, "v.mp4");
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, Buffer.from("video"));
  return { db, cookie, draftId: draft.id, accountId, root };
}

function getReq(cookie?: string): Request {
  return new Request("http://x/api/drafts/d/poster-options", {
    headers: cookie ? { cookie } : {},
  });
}

function ctxOf(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("GET /api/drafts/[id]/poster-options", () => {
  it("未登录 401", async () => {
    const { draftId } = seed("po-anon");
    const res = await GET(getReq(), ctxOf(draftId));
    expect(res.status).toBe(401);
  });

  it("他人草稿 404", async () => {
    seed("po-other");
    const db = openDb(dbPath());
    const other = createAccount(db, { email: "other@test.com", password: "secret123" });
    const draft = createDraft(db, { accountId: other.id, title: "他人" });
    db.close();
    const cookie = sessionCookieFor("parent@test.com");
    const res = await GET(getReq(cookie), ctxOf(draft.id));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("DRAFT_NOT_FOUND");
  });

  it("已发布草稿 409", async () => {
    const { db, cookie, draftId } = seed("po-published");
    db.prepare("UPDATE content_drafts SET status = 'published' WHERE id = ?").run(draftId);
    const res = await GET(getReq(cookie), ctxOf(draftId));
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("封面");
  });

  it("成功：现抽两帧并返回当前封面/两帧的媒体 URL", async () => {
    const { db, cookie, draftId } = seed("po-ok");
    setFrameExtractor(async (_video, out, seconds) => {
      writeFileSync(out, Buffer.from(`frame-${seconds}`));
      return true;
    });
    const res = await GET(getReq(cookie), ctxOf(draftId));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.poster.current).toBeNull();
    expect(body.poster.frame05).toMatch(/^\/api\/media\/.+\?v=\d+$/);
    expect(body.poster.frame10).toMatch(/^\/api\/media\/.+\?v=\d+$/);
    const draft = getDraft(db, draftId)!;
    expect(existsSync(path.join(process.env.UPLOADS_DIR!, posterCandidateRelPathFor(draft.videoPath, "frame-05")))).toBe(true);
    expect(existsSync(path.join(process.env.UPLOADS_DIR!, posterCandidateRelPathFor(draft.videoPath, "frame-10")))).toBe(true);
  });
});

describe("POST /api/drafts/[id]/poster", () => {
  it("来源非法 400", async () => {
    const { cookie, draftId } = seed("pc-bad");
    const res = await commitPoster(
      new Request("http://x", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ source: "nope" }),
      }),
      ctxOf(draftId)
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("INVALID_SOURCE");
  });

  it("候选文件不存在 409", async () => {
    const { cookie, draftId } = seed("pc-missing");
    const res = await commitPoster(
      new Request("http://x", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ source: "frame-05" }),
      }),
      ctxOf(draftId)
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("POSTER_SOURCE_MISSING");
  });

  it("成功：候选覆盖最终封面并写库", async () => {
    const { db, cookie, draftId, root } = seed("pc-ok");
    const draft = getDraft(db, draftId)!;
    const candidate = posterCandidateRelPathFor(draft.videoPath, "frame-10");
    writeFileSync(path.join(root, candidate), Buffer.from("picked"));

    const res = await commitPoster(
      new Request("http://x", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ source: "frame-10" }),
      }),
      ctxOf(draftId)
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    const finalRel = posterRelPathFor(draft.videoPath);
    expect(body.poster.path).toBe(finalRel);
    expect(readFileSync(path.join(root, finalRel)).toString()).toBe("picked");
    expect(getDraft(db, draftId)!.posterPath).toBe(finalRel);
    expect(existsSync(path.join(root, candidate))).toBe(false);
  });
});

describe("POST /api/drafts/[id]/poster-upload", () => {
  function uploadReq(cookie: string, file: File): Request {
    const form = new FormData();
    form.append("file", file);
    return new Request("http://x/api/drafts/d/poster-upload", {
      method: "POST",
      headers: { cookie },
      body: form,
    });
  }

  it("未登录 401", async () => {
    const { draftId } = seed("pu-anon");
    const res = await uploadPoster(
      uploadReq("", new File(["x"], "a.png", { type: "image/png" })),
      ctxOf(draftId)
    );
    expect(res.status).toBe(401);
  });

  it("格式不支持 415", async () => {
    const { cookie, draftId } = seed("pu-type");
    const res = await uploadPoster(
      uploadReq(cookie, new File(["x"], "a.heic", { type: "image/heic" })),
      ctxOf(draftId)
    );
    expect(res.status).toBe(415);
  });

  it("超过 10MB 413", async () => {
    const { cookie, draftId } = seed("pu-big");
    const res = await uploadPoster(
      uploadReq(
        cookie,
        new File([new Uint8Array(10 * 1024 * 1024 + 1)], "a.jpg", { type: "image/jpeg" })
      ),
      ctxOf(draftId)
    );
    expect(res.status).toBe(413);
  });

  it("成功：返回暂存图 URL", async () => {
    const { cookie, draftId } = seed("pu-ok");
    setImageNormalizer(async (_input, out) => {
      writeFileSync(out, Buffer.from("normalized"));
      return true;
    });
    const res = await uploadPoster(
      uploadReq(cookie, new File(["img"], "a.jpg", { type: "image/jpeg" })),
      ctxOf(draftId)
    );
    expect(res.status).toBe(200);
    expect((await res.json()).poster.url).toMatch(/^\/api\/media\/.+\?v=\d+$/);
  });

  it("规范化失败 500", async () => {
    const { cookie, draftId } = seed("pu-fail");
    setImageNormalizer(async () => false);
    const res = await uploadPoster(
      uploadReq(cookie, new File(["img"], "a.jpg", { type: "image/jpeg" })),
      ctxOf(draftId)
    );
    expect(res.status).toBe(500);
  });
});
