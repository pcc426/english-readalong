// 管理端删单张奖品照片（V0.5 票 05）：剩最后 1 张 → 409 last_photo；
// 否则删行 + 删文件。photoId 必须属于当前 prizeId（防跨奖品删除）。
import { NextResponse } from "next/server";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import { deletePhoto } from "@/lib/domain/shop";
import { errorResponse } from "@/lib/http";
import { deletePrizePhotoFile } from "@/lib/shop/photo";
import { forbidden, shopErrorResponse } from "../../../../shared";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; photoId: string }> };

export async function DELETE(req: Request, ctx: Ctx) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  const { id, photoId } = await ctx.params;
  const db = openDb(dbPath());
  try {
    const prize = db.prepare("SELECT id FROM prizes WHERE id = ?").get(id);
    if (!prize) {
      return errorResponse(404, "prize_not_found", "奖品不存在或已下架");
    }
    // 限定在本奖品内查找：别的奖品的 photoId 一律当作不存在
    const photo = db
      .prepare(
        "SELECT id, path FROM prize_photos WHERE id = ? AND prize_id = ?"
      )
      .get(photoId, id) as { id: string; path: string } | undefined;
    if (!photo) {
      return errorResponse(404, "photo_not_found", "照片不存在");
    }

    deletePhoto(db, photoId);
    try {
      deletePrizePhotoFile(photo.path);
    } catch {
      // 行已删；文件清理失败按票 03 幂等约定容忍，不阻塞响应
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    const mapped = shopErrorResponse(err);
    if (mapped) return mapped;
    throw err;
  } finally {
    db.close();
  }
}
