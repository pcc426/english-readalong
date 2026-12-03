// 管理端奖品照片上传（V0.5 票 05）：multipart 字段 file，走票 03 的校验与规范化。
// 上限 3 张（409 photo_limit）、单张 ≤2MB；内容大小既在 multipart 总长上预检，
// 也在解析后按 file.size 复核；落盘成功但写库失败时清掉刚落的图，避免孤儿文件。
import { NextResponse } from "next/server";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import { addPhoto, MAX_PRIZE_PHOTOS } from "@/lib/domain/shop";
import { errorResponse } from "@/lib/http";
import { mediaUrl } from "@/lib/media-url";
import {
  checkPrizePhotoUpload,
  deletePrizePhotoFile,
  MAX_PRIZE_PHOTO_BYTES,
  savePrizePhoto,
} from "@/lib/shop/photo";
import {
  forbidden,
  photoLimitResponse,
  shopErrorResponse,
} from "../../../shared";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** multipart 边界与字段头的宽容余量：文件本体仍按 2MB 严格校验 */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function photoCount(db: ReturnType<typeof openDb>, prizeId: string): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM prize_photos WHERE prize_id = ?")
      .get(prizeId) as { n: number }
  ).n;
}

export async function POST(req: Request, ctx: Ctx) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  const { id } = await ctx.params;
  const db = openDb(dbPath());
  try {
    // 先确认奖品存在：避免 savePrizePhoto 落盘后 addPhoto 才报 prize_not_found
    const prize = db.prepare("SELECT id FROM prizes WHERE id = ?").get(id);
    if (!prize) {
      return errorResponse(404, "prize_not_found", "奖品不存在或已下架");
    }
    if (photoCount(db, id) >= MAX_PRIZE_PHOTOS) {
      return photoLimitResponse();
    }

    // 解析前按 Content-Length 预检：超大包不整块进内存（multipart 开销之外的余量）
    const rawLength = req.headers.get("content-length");
    const contentLength = rawLength === null ? Number.NaN : Number(rawLength);
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_PRIZE_PHOTO_BYTES + MULTIPART_OVERHEAD_BYTES
    ) {
      return errorResponse(400, "TOO_LARGE", "单张图片不能超过 2MB");
    }

    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return errorResponse(400, "INVALID_FORM", "上传内容不是有效的表单数据");
    }
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return errorResponse(400, "MISSING_FILE", "请选择奖品图片");
    }
    const check = checkPrizePhotoUpload(file.name, file.type, file.size);
    if (!check.ok) {
      if (check.reason === "size") {
        return errorResponse(400, "TOO_LARGE", "单张图片不能超过 2MB");
      }
      return errorResponse(
        400,
        "UNSUPPORTED_FORMAT",
        "仅支持 JPG / PNG / WebP 图片"
      );
    }

    const relPath = await savePrizePhoto(id, file, check.ext);
    if (!relPath) {
      return errorResponse(
        500,
        "PHOTO_PROCESS_FAILED",
        "图片处理失败，请换一张试试"
      );
    }

    try {
      const photo = addPhoto(db, id, relPath);
      return NextResponse.json(
        {
          photo: {
            id: photo.id,
            url: mediaUrl(photo.path),
            sort: photo.sort,
          },
        },
        { status: 201 }
      );
    } catch (err) {
      // 写库失败：清掉刚落的图；并发下被其他请求占满 3 张也收敛成 409 photo_limit
      deletePrizePhotoFile(relPath);
      const mapped = shopErrorResponse(err);
      if (mapped) return mapped;
      if (photoCount(db, id) >= MAX_PRIZE_PHOTOS) return photoLimitResponse();
      return errorResponse(
        400,
        "BAD_REQUEST",
        err instanceof Error ? err.message : "照片保存失败"
      );
    }
  } finally {
    db.close();
  }
}
