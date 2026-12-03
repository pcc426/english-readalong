// 管理端全量兑换记录（V0.5 票 05）：join 账号 email，新到旧，固定每页 10 条。
// 时间保持库里原始字符串，北京时间展示由前端（票 07）负责。
import { NextResponse } from "next/server";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import { listAllRedemptions } from "@/lib/domain/shop";
import { parsePage } from "@/app/api/shop/shared";
import { ADMIN_REDEMPTIONS_PAGE_SIZE, forbidden } from "../shared";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  const page = parsePage(new URL(req.url).searchParams.get("page"));
  const db = openDb(dbPath());
  try {
    const result = listAllRedemptions(db, {
      page,
      pageSize: ADMIN_REDEMPTIONS_PAGE_SIZE,
    });
    return NextResponse.json(result);
  } finally {
    db.close();
  }
}
