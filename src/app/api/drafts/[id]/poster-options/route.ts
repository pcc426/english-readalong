// 换封面候选（V0.4.4）：GET /api/drafts/[id]/poster-options
// 打开弹框时现抽 0:05 / 0:10 两帧到暂存路径，返回当前封面与两张候选的鉴权媒体 URL。
// 仅本人、仅 proofreading（与句子编辑同一守卫）。URL 带时间戳版本，
// 避免同一文件名被浏览器缓存成上一轮的帧。
import { NextResponse } from "next/server";
import { resolveEditableDraft } from "../sentences/shared";
import { extractPosterCandidates } from "@/lib/drafts/poster-change";
import { mediaUrl } from "@/lib/media-url";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function versioned(rel: string | null, version: number): string | null {
  return rel ? `${mediaUrl(rel)}?v=${version}` : null;
}

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const resolved = resolveEditableDraft(req, id, "封面");
  if (!resolved.ok) return resolved.response;
  const { db, draft } = resolved;
  try {
    const candidates = await extractPosterCandidates(draft);
    const v = Date.now();
    return NextResponse.json({
      poster: {
        current: versioned(draft.posterPath, v),
        frame05: versioned(candidates.frame05, v),
        frame10: versioned(candidates.frame10, v),
      },
    });
  } finally {
    db.close();
  }
}
