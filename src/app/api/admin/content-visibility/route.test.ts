import { describe, expect, it } from "vitest";
import { GET } from "./route";
import { dbPath, openDb } from "@/lib/db";
import { setStandardContentPublic } from "@/lib/settings/content-visibility";
import { setupDb, sessionCookieFor } from "@/lib/testing/auth-test-utils";

function get(cookie?: string) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return GET(new Request("http://x/api/admin/content-visibility", { headers }));
}

describe("GET /api/admin/content-visibility（v0.3.6；V0.5.1 移除 PUT）", () => {
  it("未登录 401", async () => {
    setupDb("ra-visibility-admin");
    expect((await get()).status).toBe(401);
  });

  it("非管理员 403", async () => {
    setupDb("ra-visibility-admin");
    const cookie = sessionCookieFor("parent@test.com");
    expect((await get(cookie)).status).toBe(403);
  });

  it("管理员读取默认关闭", async () => {
    setupDb("ra-visibility-admin");
    const cookie = sessionCookieFor("admin@test.com", true);
    const res = await get(cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ standardContentPublic: false });
  });

  it("管理员能读到脚本写入后的状态（模拟服务器脚本切换）", async () => {
    setupDb("ra-visibility-admin");
    const cookie = sessionCookieFor("admin@test.com", true);
    const db = openDb(process.env.DB_PATH ?? dbPath());
    setStandardContentPublic(db, true);
    db.close();

    const res = await get(cookie);
    expect(await res.json()).toEqual({ standardContentPublic: true });
  });

  it("路由不再导出写入口（PUT 已移除）", async () => {
    const mod = await import("./route");
    expect("PUT" in mod).toBe(false);
  });
});
