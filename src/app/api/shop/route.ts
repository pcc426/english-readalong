// 家庭端星星商城列表（V0.5 票 04）：
// 可用星星 + 已上架奖品分页；售罄照常返回（soldOut 驱动前端置灰），下架不进列表。
import { NextResponse } from "next/server";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import { availableStars, listShopPrizes } from "@/lib/domain/shop";
import { mediaUrl } from "@/lib/media-url";
import { parsePage, SHOP_PAGE_SIZE } from "./shared";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;

  const page = parsePage(new URL(req.url).searchParams.get("page"));
  const db = openDb(dbPath());
  try {
    const prizes = listShopPrizes(db, { page, pageSize: SHOP_PAGE_SIZE });
    return NextResponse.json({
      availableStars: availableStars(db, auth.account.id),
      prizes: {
        // 家庭端只暴露卡片所需字段：照片给 /api/media 鉴权 URL（路径已相对 uploads 根）
        items: prizes.items.map((prize) => ({
          id: prize.id,
          name: prize.name,
          starCost: prize.starCost,
          soldOut: prize.soldOut,
          photos: prize.photos.map((photo) => mediaUrl(photo.path)),
        })),
        total: prizes.total,
        page: prizes.page,
        pageSize: prizes.pageSize,
      },
    });
  } finally {
    db.close();
  }
}
