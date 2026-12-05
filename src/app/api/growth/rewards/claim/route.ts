import { NextResponse } from "next/server";
import { requireAccount } from "@/lib/auth/guard";
import { openDb, dbPath } from "@/lib/db";
import { claimPendingStreakRewards } from "@/lib/domain/streak-reward";

export const dynamic = "force-dynamic";

/** 领取全部待领连击奖励；幂等，重复调用只会领到剩余 pending。 */
export function POST(req: Request) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;

  const db = openDb(dbPath());
  try {
    return NextResponse.json(
      claimPendingStreakRewards(db, auth.account.id)
    );
  } finally {
    db.close();
  }
}
