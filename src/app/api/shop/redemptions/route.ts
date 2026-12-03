// 家庭端「我的兑换记录」（V0.5 票 04）：本账号记录，新到旧，pageSize 固定 5。
import { NextResponse } from "next/server";
import { requireAccount } from "@/lib/auth/guard";
import { dbPath, openDb } from "@/lib/db";
import { listMyRedemptions } from "@/lib/domain/shop";
import { parsePage, REDEMPTIONS_PAGE_SIZE } from "../shared";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;

  const page = parsePage(new URL(req.url).searchParams.get("page"));
  const db = openDb(dbPath());
  try {
    return NextResponse.json(
      listMyRedemptions(db, auth.account.id, {
        page,
        pageSize: REDEMPTIONS_PAGE_SIZE,
      })
    );
  } finally {
    db.close();
  }
}
