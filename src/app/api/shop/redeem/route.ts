// 家庭端兑换（V0.5 票 04）：校验登录后调用领域层 redeem。
// 防连点由领域层事务内条件 UPDATE（stock>0）保证，路由不做锁；
// ShopError 的三个业务 code 映射 4xx，请求体校验失败统一 400。
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import {
  redeem,
  ShopError,
  type ShopErrorCode,
} from "@/lib/domain/shop";
import { errorResponse } from "@/lib/http";
import { badRequest } from "../shared";

export const dynamic = "force-dynamic";

const redeemSchema = z.object({ prizeId: z.string().min(1) });

/** 业务冲突 → HTTP 状态：星星不足 402、售罄 409、奖品不存在/下架 404 */
const SHOP_ERROR_STATUS: Partial<Record<ShopErrorCode, number>> = {
  insufficient_stars: 402,
  out_of_stock: 409,
  prize_not_found: 404,
};

export async function POST(req: Request) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;

  let input: { prizeId: string };
  try {
    input = redeemSchema.parse(await req.json());
  } catch {
    return badRequest();
  }

  const db = openDb(dbPath());
  try {
    // 成功体：消耗星星、兑换后剩余、本次流水快照（spec API 设计节）
    return NextResponse.json(redeem(db, auth.account.id, input.prizeId));
  } catch (err) {
    if (err instanceof ShopError) {
      return errorResponse(
        SHOP_ERROR_STATUS[err.code] ?? 400,
        err.code,
        err.message
      );
    }
    throw err;
  } finally {
    db.close();
  }
}
