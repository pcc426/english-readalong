// 管理端商城路由共享小件（V0.5 票 05）：管理员拒绝形状、ShopError → HTTP 映射、
// 列表固定页大小与奖品出参整形。路由只做鉴权/解析/映射，业务规则全部在领域层。
import type { NextResponse } from "next/server";
import type { Db } from "@/lib/db";
import {
  MAX_PRIZE_PHOTOS,
  ShopError,
  type AdminPrize,
  type Prize,
  type ShopErrorCode,
} from "@/lib/domain/shop";
import { errorResponse } from "@/lib/http";
import { mediaUrl } from "@/lib/media-url";

/** 管理端奖品列表固定每页 5 条（spec 第二节，原型 M1 定稿） */
export const ADMIN_PRIZES_PAGE_SIZE = 5;
/** 管理端兑换记录固定每页 10 条（spec API 设计节） */
export const ADMIN_REDEMPTIONS_PAGE_SIZE = 10;

/** 非管理员统一 403，形状与现有 admin 路由一致 */
export function forbidden(): NextResponse {
  return errorResponse(403, "FORBIDDEN", "仅管理员可执行此操作");
}

/** 领域业务错误 → 4xx：删除冲突 409、奖品缺失 404；其余按 400 兜底（管理端不会出现） */
const SHOP_ERROR_STATUS: Record<ShopErrorCode, number> = {
  insufficient_stars: 402,
  out_of_stock: 409,
  prize_not_found: 404,
  has_redemptions: 409,
  last_photo: 409,
};

/** ShopError 统一映射；非 ShopError 返回 null，由调用方决定 400/500 */
export function shopErrorResponse(err: unknown): NextResponse | null {
  if (!(err instanceof ShopError)) return null;
  return errorResponse(SHOP_ERROR_STATUS[err.code], err.code, err.message);
}

/** 照片 3 张上限（领域层 addPhoto 的普通 Error 也收敛到这个 code） */
export function photoLimitResponse(): NextResponse {
  return errorResponse(
    409,
    "photo_limit",
    `每个奖品最多 ${MAX_PRIZE_PHOTOS} 张照片`
  );
}

/** 管理端奖品行：照片带 id（删图/排序要用）+ 鉴权媒体 URL，数组顺序即 sort 顺序 */
export function adminPrizeJson(prize: Prize, redeemCount?: number) {
  const count =
    redeemCount ?? ("redeemCount" in prize ? (prize as AdminPrize).redeemCount : 0);
  return {
    id: prize.id,
    name: prize.name,
    starCost: prize.starCost,
    stock: prize.stock,
    enabled: prize.enabled,
    redeemCount: count,
    photos: prize.photos.map((photo) => ({
      id: photo.id,
      url: mediaUrl(photo.path),
    })),
    createdAt: prize.createdAt,
    updatedAt: prize.updatedAt,
  };
}

/** 单个奖品的实时兑换次数（PATCH 回包补齐 redeemCount 用） */
export function redeemCountFor(db: Db, prizeId: string): number {
  return (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM star_redemptions WHERE prize_id = ?"
      )
      .get(prizeId) as { n: number }
  ).n;
}
