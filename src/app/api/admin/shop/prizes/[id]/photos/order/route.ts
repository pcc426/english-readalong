// 管理端照片排序（V0.5 票 05）：body { ids }，ids 必须且只能包含该奖品现有全部照片，
// 第一个即首图；集合不符（缺漏/混入/重复/跨奖品 id）一律 400，不静默丢图。
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import { reorderPhotos } from "@/lib/domain/shop";
import { errorResponse } from "@/lib/http";
import { forbidden, shopErrorResponse } from "../../../../shared";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const orderSchema = z.object({ ids: z.array(z.string().min(1)) });

export async function PUT(req: Request, ctx: Ctx) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  const { id } = await ctx.params;
  let input: z.infer<typeof orderSchema>;
  try {
    input = orderSchema.parse(await req.json());
  } catch {
    return errorResponse(400, "BAD_REQUEST", "请求格式不对");
  }

  const db = openDb(dbPath());
  try {
    reorderPhotos(db, id, input.ids);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const mapped = shopErrorResponse(err);
    if (mapped) return mapped;
    return errorResponse(
      400,
      "INVALID_ORDER",
      err instanceof Error ? err.message : "照片顺序不正确"
    );
  } finally {
    db.close();
  }
}
