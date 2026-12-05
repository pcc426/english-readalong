// 教材内容可见性（v0.3.6）：管理员只读查询全局开关。
// V0.5.1 起移除 PUT：打开标准内容对家庭账号可见是强监管功能，切换必须由运维
// 在服务器执行 scripts/set-content-visibility.ts，界面与接口都不提供写入口。
// 关闭 = 标准内容仅管理员可见（默认）；开启 = 恢复所有账号可见。
import { NextResponse } from "next/server";
import { dbPath, openDb } from "@/lib/db";
import { requireAccount } from "@/lib/auth/guard";
import { errorResponse } from "@/lib/http";
import { isStandardContentPublic } from "@/lib/settings/content-visibility";

export const dynamic = "force-dynamic";

function forbidden(): NextResponse {
  return errorResponse(403, "FORBIDDEN", "仅管理员可执行此操作");
}

export function GET(req: Request) {
  const auth = requireAccount(req);
  if (!auth.ok) return auth.response;
  if (!auth.account.isAdmin) return forbidden();

  const db = openDb(dbPath());
  try {
    return NextResponse.json({
      standardContentPublic: isStandardContentPublic(db),
    });
  } finally {
    db.close();
  }
}
