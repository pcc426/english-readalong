// 换封面上传（V0.4.4）：POST /api/drafts/[id]/poster-upload（multipart，字段 file）
// 仅暂存：校验格式/大小 → ffmpeg 缩到宽 ≤720 的 JPEG → 返回可预览的鉴权 URL。
// 真正生效要再调 POST /api/drafts/[id]/poster（source=upload）。
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http";
import { resolveEditableDraft } from "../sentences/shared";
import {
  checkPosterUploadFormat,
  MAX_POSTER_UPLOAD_BYTES,
  stagePosterUpload,
} from "@/lib/drafts/poster-change";
import { mediaUrl } from "@/lib/media-url";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const resolved = resolveEditableDraft(req, id, "封面");
  if (!resolved.ok) return resolved.response;
  const { db, draft } = resolved;
  try {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return errorResponse(400, "INVALID_FORM", "上传内容不是有效的表单数据");
    }
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return errorResponse(400, "MISSING_FILE", "请选择封面图片");
    }
    const format = checkPosterUploadFormat(file.name, file.type);
    if (!format.ok) {
      return errorResponse(415, "UNSUPPORTED_FORMAT", "仅支持 JPG / PNG / WebP 图片");
    }
    if (file.size > MAX_POSTER_UPLOAD_BYTES) {
      return errorResponse(413, "TOO_LARGE", "图片超过 10MB，请压缩后再上传");
    }
    const rel = await stagePosterUpload(draft, file, format.ext);
    if (!rel) {
      return errorResponse(500, "POSTER_PROCESS_FAILED", "图片处理失败，请换一张试试");
    }
    return NextResponse.json({ poster: { url: `${mediaUrl(rel)}?v=${Date.now()}` } });
  } finally {
    db.close();
  }
}
