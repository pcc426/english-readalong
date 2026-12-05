import { describe, expect, it } from "vitest";
import { POST } from "./route";
import { setupDb, sessionCookieFor } from "@/lib/testing/auth-test-utils";
import { beijingToday } from "@/lib/domain/beijing-date";

function post(cookie?: string) {
  return POST(
    new Request("http://x/api/growth/rewards/claim", {
      method: "POST",
      headers: cookie ? { cookie } : undefined,
    })
  );
}

describe("POST /api/growth/rewards/claim", () => {
  it("未登录 401", async () => {
    setupDb("ra-claim-api");
    const res = await post();
    expect(res.status).toBe(401);
  });

  it("领取全部待领奖励，重复调用幂等", async () => {
    const db = setupDb("ra-claim-api");
    const cookie = sessionCookieFor("parent@test.com");
    const account = db
      .prepare("SELECT id FROM accounts WHERE email = 'parent@test.com'")
      .get() as { id: string };
    db.prepare(
      `INSERT INTO streak_rewards
         (account_id, achieved_on, streak_days, base_stars, stars, status)
       VALUES (?, '2026-12-05', 5, 50, 15, 'pending')`
    ).run(account.id);
    db.prepare(
      `INSERT INTO streak_rewards
         (account_id, achieved_on, streak_days, base_stars, stars, status)
       VALUES (?, '2026-12-10', 10, 40, 12, 'pending')`
    ).run(account.id);

    const res = await post(cookie);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ claimedCount: 2, claimedStars: 27 });

    const rows = db
      .prepare(
        "SELECT kind, stars, occurred_on FROM star_ledger WHERE account_id = ? ORDER BY id"
      )
      .all(account.id) as Array<{
      kind: string;
      stars: number;
      occurred_on: string;
    }>;
    expect(rows).toEqual([
      { kind: "reward", stars: 15, occurred_on: beijingToday() },
      { kind: "reward", stars: 12, occurred_on: beijingToday() },
    ]);
    expect(
      db
        .prepare(
          "SELECT status, claimed_at FROM streak_rewards WHERE account_id = ? ORDER BY achieved_on"
        )
        .all(account.id)
    ).toEqual([
      { status: "claimed", claimed_at: expect.any(String) },
      { status: "claimed", claimed_at: expect.any(String) },
    ]);

    const again = await post(cookie);
    expect(await again.json()).toEqual({ claimedCount: 0, claimedStars: 0 });
  });

  it("只领取本账号的待领奖励", async () => {
    const db = setupDb("ra-claim-api");
    const cookie = sessionCookieFor("parent@test.com");
    const account = db
      .prepare("SELECT id FROM accounts WHERE email = 'parent@test.com'")
      .get() as { id: string };
    db.prepare(
      "INSERT INTO accounts (id, email, password_hash) VALUES ('other', 'other@test.com', 'x')"
    ).run();
    db.prepare(
      `INSERT INTO streak_rewards
         (account_id, achieved_on, streak_days, base_stars, stars, status)
       VALUES (?, '2026-12-05', 5, 50, 15, 'pending')`
    ).run(account.id);
    db.prepare(
      `INSERT INTO streak_rewards
         (account_id, achieved_on, streak_days, base_stars, stars, status)
       VALUES ('other', '2026-12-05', 5, 50, 15, 'pending')`
    ).run();

    expect(await (await post(cookie)).json()).toEqual({
      claimedCount: 1,
      claimedStars: 15,
    });
    expect(
      db
        .prepare("SELECT status FROM streak_rewards WHERE account_id = 'other'")
        .get()
    ).toEqual({ status: "pending" });
  });
});
