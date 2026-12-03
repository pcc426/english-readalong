// 管理端单个奖品（V0.5 票 05）：
// PATCH 局部更新名称/星数/库存/上架状态（仅改传入字段，库存不做下限校验）；
// DELETE 有兑换记录 → 409 has_redemptions，否则删库并按领域层返回的路径清单清文件。
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import { deletePrize, updatePrize } from "@/lib/domain/shop";
import { errorResponse } from "@/lib/http";
import { clearPrizePhotoDir, deletePrizePhotoFile } from "@/lib/shop/photo";
import {
  adminPrizeJson,
  forbidden,
  redeemCountFor,
  shopErrorResponse,
} from "../../shared";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const updateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  starCost: z.number().int().min(1).optional(),
  stock: z.number().int().min(0).optional(),
  enabled: z.boolean().optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  const { id } = await ctx.params;
  let input: z.infer<typeof updateSchema>;
  try {
    input = updateSchema.parse(await req.json());
  } catch {
    return errorResponse(400, "BAD_REQUEST", "请求格式不对");
  }

  const db = openDb(dbPath());
  try {
    const prize = updatePrize(db, id, input);
    return NextResponse.json({
      prize: adminPrizeJson(prize, redeemCountFor(db, id)),
    });
  } catch (err) {
    const mapped = shopErrorResponse(err);
    if (mapped) return mapped;
    return errorResponse(
      400,
      "BAD_REQUEST",
      err instanceof Error ? err.message : "请求格式不对"
    );
  } finally {
    db.close();
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  const { id } = await ctx.params;
  const db = openDb(dbPath());
  try {
    const paths = deletePrize(db, id);
    // 数据库删除已提交；文件清理幂等且失败不回滚（票 03 约定）。
    // 先按返回的路径清单逐张删，再清整个目录兜住暂存文件/孤儿文件。
    for (const relPath of paths) {
      try {
        deletePrizePhotoFile(relPath);
      } catch {
        // 单张删除失败不阻塞其余清理
      }
    }
    try {
      clearPrizePhotoDir(id);
    } catch {
      // 目录清理失败不回滚已删除的数据库行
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
