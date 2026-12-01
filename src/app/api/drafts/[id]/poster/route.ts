// 提交换封面（V0.4.4）：POST /api/drafts/[id]/poster，body { source }
// source ∈ frame-05 | frame-10 | upload，取自 poster-options / poster-upload 的暂存候选。
// 选中项复制覆盖 <uuid>.poster.jpg（路径不变），写 poster_path，清理其余候选；
// 内容包无需改写——已发布内容用的也是同一路径，列表立即显示新封面。
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http";
import { resolveEditableDraft } from "../sentences/shared";
import { applyPosterCandidate } from "@/lib/drafts/poster-change";
import type { PosterCandidateTag } from "@/lib/drafts/poster";
import { mediaUrl } from "@/lib/media-url";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const SOURCES: readonly PosterCandidateTag[] = ["frame-05", "frame-10", "upload"];

function isSource(value: unknown): value is PosterCandidateTag {
  return typeof value === "string" && SOURCES.includes(value as PosterCandidateTag);
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const resolved = resolveEditableDraft(req, id, "封面");
  if (!resolved.ok) return resolved.response;
  const { db, draft } = resolved;
  try {
    const body = (await req.json().catch(() => null)) as { source?: unknown } | null;
    if (!isSource(body?.source)) {
      return errorResponse(400, "INVALID_SOURCE", "封面来源不认识，请刷新后重试");
    }
    const posterPath = applyPosterCandidate(db, draft, body.source);
    if (!posterPath) {
      return errorResponse(409, "POSTER_SOURCE_MISSING", "候选封面已失效，请重新打开换封面");
    }
    return NextResponse.json({
      poster: { path: posterPath, url: `${mediaUrl(posterPath)}?v=${Date.now()}` },
    });
  } finally {
    db.close();
  }
}
