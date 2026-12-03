// 管理端奖品列表与新建（V0.5 票 05）：
// GET 含下架奖品、每行 redeemCount、固定每页 5 条；POST 建行（先有奖品行才能挂照片）。
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import { createPrize, listAdminPrizes } from "@/lib/domain/shop";
import { errorResponse } from "@/lib/http";
import { parsePage } from "@/app/api/shop/shared";
import {
  ADMIN_PRIZES_PAGE_SIZE,
  adminPrizeJson,
  forbidden,
  shopErrorResponse,
} from "../shared";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  name: z.string().trim().min(1),
  starCost: z.number().int().min(1),
  stock: z.number().int().min(0),
  enabled: z.boolean().optional(),
});

export function GET(req: Request) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  const page = parsePage(new URL(req.url).searchParams.get("page"));
  const db = openDb(dbPath());
  try {
    const result = listAdminPrizes(db, {
      page,
      pageSize: ADMIN_PRIZES_PAGE_SIZE,
    });
    return NextResponse.json({
      items: result.items.map((prize) => adminPrizeJson(prize)),
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
    });
  } finally {
    db.close();
  }
}

export async function POST(req: Request) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  let input: z.infer<typeof createSchema>;
  try {
    input = createSchema.parse(await req.json());
  } catch {
    return errorResponse(400, "BAD_REQUEST", "请求格式不对");
  }

  const db = openDb(dbPath());
  try {
    const prize = createPrize(db, input);
    return NextResponse.json(
      { prize: adminPrizeJson(prize) },
      { status: 201 }
    );
  } catch (err) {
    const mapped = shopErrorResponse(err);
    if (mapped) return mapped;
    // zod 已先行校验，这里只是领域层输入兜底
    return errorResponse(
      400,
      "BAD_REQUEST",
      err instanceof Error ? err.message : "请求格式不对"
    );
  } finally {
    db.close();
  }
}
