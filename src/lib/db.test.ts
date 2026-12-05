import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { openDb, type Db } from "./db";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups) fn();
  cleanups.length = 0;
  delete process.env.DB_PATH;
});

function makeDbDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function columnNames(db: Db, table: string): string[] {
  return (
    db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  ).map((r) => r.name);
}

/** 12 号票之前的旧库：content_drafts 没有 unit_id/module_kind 两列 */
function createLegacyDraftsTable(dbPath: string): void {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS content_drafts (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id),
      title TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'custom',
      status TEXT NOT NULL DEFAULT 'transcribing'
        CHECK (status IN ('transcribing', 'proofreading', 'published')),
      video_path TEXT NOT NULL,
      transcribe_task_id TEXT,
      transcribe_error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  db.prepare(
    `INSERT INTO accounts (id, email, password_hash) VALUES ('acc-1', 'legacy@test.com', 'x')`
  ).run();
  db.prepare(
    `INSERT INTO content_drafts (id, account_id, title, video_path)
     VALUES ('legacy-1', 'acc-1', '旧草稿', 'acc-1/v.mp4')`
  ).run();
  db.close();
}

describe("openDb 的 content_drafts 迁移（12 号票）", () => {
  it("旧库补齐 unit_id/module_kind 两列，旧数据原样保留且可继续写入", () => {
    const p = path.join(makeDbDir("ra-migrate-"), "readalong.db");
    createLegacyDraftsTable(p);

    const db = openDb(p);
    try {
      const cols = columnNames(db, "content_drafts");
      expect(cols).toContain("unit_id");
      expect(cols).toContain("module_kind");

      // 旧行保留，新列取 NULL
      const legacy = db
        .prepare("SELECT * FROM content_drafts WHERE id = 'legacy-1'")
        .get() as { title: string; unit_id: string | null; module_kind: string | null };
      expect(legacy.title).toBe("旧草稿");
      expect(legacy.unit_id).toBeNull();
      expect(legacy.module_kind).toBeNull();

      // 补列后新行可带 unit/module
      db.prepare(
        `INSERT INTO content_drafts (id, account_id, title, video_path, type, unit_id, module_kind)
         VALUES ('std-1', 'acc-1', '标准草稿', 'acc-1/v.mp4', 'standard', '五上-U2', 'Story time')`
      ).run();
      const std = db
        .prepare("SELECT type, unit_id, module_kind FROM content_drafts WHERE id = 'std-1'")
        .get();
      expect(std).toEqual({
        type: "standard",
        unit_id: "五上-U2",
        module_kind: "Story time",
      });
    } finally {
      db.close();
    }
  });

  it("新库直接建出两列，重复 openDb 幂等不报错", () => {
    const p = path.join(makeDbDir("ra-fresh-"), "readalong.db");
    const db = openDb(p);
    expect(columnNames(db, "content_drafts")).toContain("unit_id");
    expect(columnNames(db, "content_drafts")).toContain("module_kind");
    db.close();

    const again = openDb(p);
    expect(columnNames(again, "content_drafts")).toContain("unit_id");
    expect(columnNames(again, "content_drafts")).toContain("module_kind");
    again.close();
  });
});

describe("openDb 的 practice_attempts 迁移（V0.3 run_id，票 04）", () => {
  /** V0.2 库：practice_attempts 已有 owner、还没有 run_id */
  function createV02AttemptsTable(dbPath: string): void {
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE practice_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        unit_id TEXT NOT NULL,
        sentence_index INTEGER NOT NULL,
        score INTEGER NOT NULL,
        stars INTEGER NOT NULL,
        owner TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    db.prepare(
      `INSERT INTO practice_attempts (unit_id, sentence_index, score, stars, owner)
       VALUES ('u2-dragon-dance', 0, 92, 3, 'acc-1')`
    ).run();
    db.close();
  }

  it("旧库补 run_id 列，旧记录保留且 run_id 为 NULL", () => {
    const p = path.join(makeDbDir("ra-migrate-run-"), "readalong.db");
    createV02AttemptsTable(p);

    const db = openDb(p);
    try {
      expect(columnNames(db, "practice_attempts")).toContain("run_id");
      const row = db
        .prepare("SELECT unit_id, score, owner, run_id FROM practice_attempts")
        .get() as {
        unit_id: string;
        score: number;
        owner: string;
        run_id: string | null;
      };
      expect(row).toEqual({
        unit_id: "u2-dragon-dance",
        score: 92,
        owner: "acc-1",
        run_id: null,
      });

      // 补列后新行可带 run_id
      db.prepare(
        `INSERT INTO practice_attempts (unit_id, sentence_index, score, stars, owner, run_id)
         VALUES ('u2-dragon-dance', 1, 88, 2, 'acc-1', 'run-1')`
      ).run();
      const inserted = db
        .prepare("SELECT run_id FROM practice_attempts WHERE sentence_index = 1")
        .get() as { run_id: string };
      expect(inserted.run_id).toBe("run-1");
    } finally {
      db.close();
    }
  });

  it("新库直接建出 run_id，重复 openDb 幂等不报错", () => {
    const p = path.join(makeDbDir("ra-fresh-run-"), "readalong.db");
    const db = openDb(p);
    expect(columnNames(db, "practice_attempts")).toContain("run_id");
    db.close();

    const again = openDb(p);
    expect(columnNames(again, "practice_attempts")).toContain("run_id");
    again.close();
  });
});

describe("openDb 的 practice_attempts 迁移（V0.2 owner）", () => {
  /** V0.1 早期库：practice_attempts 没有 owner 列 */
  function createLegacyAttemptsTable(dbPath: string): void {
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE practice_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        unit_id TEXT NOT NULL,
        sentence_index INTEGER NOT NULL,
        score INTEGER NOT NULL,
        stars INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    db.prepare(
      `INSERT INTO practice_attempts (unit_id, sentence_index, score, stars)
       VALUES ('u2-dragon-dance', 0, 92, 3)`
    ).run();
    db.close();
  }

  it("旧库补 owner 列，旧记录保留且 owner 为 NULL", () => {
    const p = path.join(makeDbDir("ra-migrate-owner-"), "readalong.db");
    createLegacyAttemptsTable(p);

    const db = openDb(p);
    try {
      expect(columnNames(db, "practice_attempts")).toContain("owner");
      const row = db
        .prepare("SELECT unit_id, score, owner FROM practice_attempts")
        .get() as { unit_id: string; score: number; owner: string | null };
      expect(row).toEqual({
        unit_id: "u2-dragon-dance",
        score: 92,
        owner: null,
      });
    } finally {
      db.close();
    }
  });
});

describe("openDb 的 practice_attempts 索引（V0.4）", () => {
  it("有 owner+created_at 索引", () => {
    const p = path.join(makeDbDir("ra-attempts-idx-"), "readalong.db");
    const db = openDb(p);
    try {
      const indexes = db
        .prepare("PRAGMA index_list(practice_attempts)")
        .all() as Array<{ name: string }>;
      expect(indexes.map((index) => index.name)).toContain(
        "idx_attempts_owner_created"
      );
    } finally {
      db.close();
    }
  });
});

describe("openDb 的 star_ledger（V0.4）", () => {
  it("新库建出 star_ledger 与唯一索引", () => {
    const p = path.join(makeDbDir("ra-stars-"), "readalong.db");
    const db = openDb(p);
    try {
      expect(columnNames(db, "star_ledger")).toEqual([
        "id",
        "account_id",
        "kind",
        "unit_id",
        "run_id",
        "stars",
        "base_stars",
        "doubled",
        "occurred_on",
        "week_start",
        "created_at",
      ]);
      const indexes = db
        .prepare("PRAGMA index_list(star_ledger)")
        .all() as Array<{ name: string; unique: number }>;
      const byName = new Map(indexes.map((index) => [index.name, index]));
      expect(byName.has("idx_star_ledger_run")).toBe(true);
      expect(byName.has("idx_star_ledger_baseline")).toBe(true);
      expect(byName.has("idx_star_ledger_account_day")).toBe(true);
      expect(byName.has("idx_star_ledger_account_week")).toBe(true);
      expect(byName.get("idx_star_ledger_run")?.unique).toBe(1);
      expect(byName.get("idx_star_ledger_baseline")?.unique).toBe(1);

      function indexSql(name: string): string {
        return (
          db
            .prepare(
              "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?"
            )
            .get(name) as { sql: string }
        ).sql;
      }
      expect(indexSql("idx_star_ledger_run")).toContain("WHERE");
      expect(indexSql("idx_star_ledger_baseline")).toContain("WHERE");
    } finally {
      db.close();
    }
  });

  it("重复 run_id 与重复 baseline 被唯一索引拦截，同内容多条 run 允许", () => {
    const p = path.join(makeDbDir("ra-stars-uniq-"), "readalong.db");
    const db = openDb(p);
    try {
      // better-sqlite3 默认开启外键约束：先建出流水引用的账号
      db.prepare(
        `INSERT INTO accounts (id, email, password_hash) VALUES ('acct-a', 'stars@test.com', 'x')`
      ).run();
      const insertRun = db.prepare(
        `INSERT INTO star_ledger
           (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
         VALUES ('acct-a', 'run', 'u1', ?, 3, 3, 0, '2026-11-05', '2026-11-02')`
      );
      const insertBaseline = db.prepare(
        `INSERT INTO star_ledger
           (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
         VALUES ('acct-a', 'baseline', 'u1', NULL, 5, 5, 0, '2026-11-01', NULL)`
      );

      insertRun.run("run-1");
      expect(() => insertRun.run("run-1")).toThrow(/UNIQUE/);
      insertRun.run("run-2"); // 同内容第二条 run 允许
      insertBaseline.run();
      expect(() => insertBaseline.run()).toThrow(/UNIQUE/);
    } finally {
      db.close();
    }
  });

  it("重复 openDb 幂等", () => {
    const p = path.join(makeDbDir("ra-stars-old-"), "readalong.db");
    const first = openDb(p);
    first.close();
    const second = openDb(p);
    try {
      expect(columnNames(second, "star_ledger")).toContain("occurred_on");
    } finally {
      second.close();
    }
  });
});

describe("openDb 的 star_ledger reward kind 迁移（V0.5.2）", () => {
  function createV051LegacyDb(dbPath: string): void {
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE star_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        kind TEXT NOT NULL CHECK (kind IN ('baseline', 'run')),
        unit_id TEXT NOT NULL,
        run_id TEXT,
        stars INTEGER NOT NULL,
        base_stars INTEGER NOT NULL,
        doubled INTEGER NOT NULL DEFAULT 0,
        occurred_on TEXT NOT NULL,
        week_start TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE UNIQUE INDEX idx_star_ledger_run
        ON star_ledger (account_id, run_id) WHERE run_id IS NOT NULL;
      CREATE UNIQUE INDEX idx_star_ledger_baseline
        ON star_ledger (account_id, unit_id) WHERE kind = 'baseline';
      CREATE INDEX idx_star_ledger_account_day
        ON star_ledger (account_id, occurred_on);
      CREATE INDEX idx_star_ledger_account_week
        ON star_ledger (account_id, unit_id, week_start);
    `);
    db.prepare(
      `INSERT INTO accounts (id, email, password_hash) VALUES ('acc-1', 'legacy@test.com', 'x')`
    ).run();
    db.prepare(
      `INSERT INTO star_ledger
         (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
       VALUES ('acc-1', 'baseline', 'u1', NULL, 5, 5, 0, '2026-11-01', NULL)`
    ).run();
    db.close();
  }

  it("旧库重建表：保留数据、允许 reward、索引恢复、重复 openDb 幂等", () => {
    const p = path.join(makeDbDir("ra-reward-migrate-"), "readalong.db");
    createV051LegacyDb(p);

    const db = openDb(p);
    try {
      const table = db
        .prepare(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'star_ledger'"
        )
        .get() as { sql: string };
      expect(table.sql).toContain("'reward'");

      expect(
        db.prepare("SELECT kind, stars FROM star_ledger").all()
      ).toEqual([{ kind: "baseline", stars: 5 }]);

      db.prepare(
        `INSERT INTO star_ledger
           (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
         VALUES ('acc-1', 'reward', 'streak-reward', NULL, 7, 7, 0, '2026-12-05', NULL)`
      ).run();
      const max = db
        .prepare("SELECT MAX(id) AS id FROM star_ledger")
        .get() as { id: number };
      expect(max.id).toBe(2);

      const indexes = (
        db.prepare("PRAGMA index_list(star_ledger)").all() as Array<{
          name: string;
        }>
      ).map((row) => row.name);
      expect(indexes).toEqual(
        expect.arrayContaining([
          "idx_star_ledger_run",
          "idx_star_ledger_baseline",
          "idx_star_ledger_account_day",
          "idx_star_ledger_account_week",
        ])
      );
      expect(
        (
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'streak_rewards'"
            )
            .get() as { name: string }
        ).name
      ).toBe("streak_rewards");
    } finally {
      db.close();
    }

    const again = openDb(p);
    try {
      expect(
        again.prepare("SELECT COUNT(*) AS n FROM star_ledger").get()
      ).toEqual({ n: 2 });
    } finally {
      again.close();
    }
  });

  it("新库建表即支持 reward", () => {
    const p = path.join(makeDbDir("ra-reward-fresh-"), "readalong.db");
    const db = openDb(p);
    try {
      db.prepare(
        `INSERT INTO accounts (id, email, password_hash) VALUES ('acc-1', 'fresh@test.com', 'x')`
      ).run();
      db.prepare(
        `INSERT INTO star_ledger
           (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
         VALUES ('acc-1', 'reward', 'streak-reward', NULL, 3, 3, 0, '2026-12-05', NULL)`
      ).run();
      expect(
        db.prepare("SELECT kind, stars FROM star_ledger").all()
      ).toEqual([{ kind: "reward", stars: 3 }]);
    } finally {
      db.close();
    }
  });
});

describe("openDb 的商城三表（V0.5，票 01）", () => {
  function tableNames(db: Db): string[] {
    return (
      db
        .prepare(
          `SELECT name FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
  }

  /** 显式索引（TEXT PRIMARY KEY 自带的 sqlite_autoindex 不算），排序后便于断言 */
  function explicitIndexNames(db: Db, table: string): string[] {
    return (
      db.prepare(`PRAGMA index_list(${table})`).all() as Array<{ name: string }>
    )
      .map((r) => r.name)
      .filter((name) => !name.startsWith("sqlite_autoindex"))
      .sort();
  }

  function indexColumns(db: Db, indexName: string): string[] {
    return (
      db.prepare(`PRAGMA index_info(${indexName})`).all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);
  }

  /** V0.4 旧库：没有任何商城表，带 accounts/star_ledger 既有数据与 kind CHECK */
  function createV04LegacyDb(dbPath: string): void {
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE star_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        kind TEXT NOT NULL CHECK (kind IN ('baseline', 'run')),
        unit_id TEXT NOT NULL,
        run_id TEXT,
        stars INTEGER NOT NULL,
        base_stars INTEGER NOT NULL,
        doubled INTEGER NOT NULL DEFAULT 0,
        occurred_on TEXT NOT NULL,
        week_start TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    db.prepare(
      `INSERT INTO accounts (id, email, password_hash) VALUES ('acc-1', 'legacy@test.com', 'x')`
    ).run();
    db.prepare(
      `INSERT INTO star_ledger
         (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
       VALUES ('acc-1', 'baseline', 'u1', NULL, 5, 5, 0, '2026-11-01', NULL)`
    ).run();
    db.close();
  }

  it("新库建出三表四索引，列结构、索引列与默认值正确", () => {
    const p = path.join(makeDbDir("ra-shop-fresh-"), "readalong.db");
    const db = openDb(p);
    try {
      const tables = tableNames(db);
      expect(tables).toContain("prizes");
      expect(tables).toContain("prize_photos");
      expect(tables).toContain("star_redemptions");

      expect(columnNames(db, "prizes")).toEqual([
        "id",
        "name",
        "star_cost",
        "stock",
        "enabled",
        "created_at",
        "updated_at",
      ]);
      expect(columnNames(db, "prize_photos")).toEqual([
        "id",
        "prize_id",
        "path",
        "sort",
        "created_at",
      ]);
      expect(columnNames(db, "star_redemptions")).toEqual([
        "id",
        "account_id",
        "prize_id",
        "prize_name",
        "stars",
        "created_at",
      ]);

      // 四索引：prize_photos 1 个 + star_redemptions 3 个；prizes 无显式索引
      expect(explicitIndexNames(db, "prizes")).toEqual([]);
      expect(explicitIndexNames(db, "prize_photos")).toEqual([
        "idx_prize_photos_prize",
      ]);
      expect(explicitIndexNames(db, "star_redemptions")).toEqual([
        "idx_star_redemptions_account",
        "idx_star_redemptions_created",
        "idx_star_redemptions_prize",
      ]);
      expect(indexColumns(db, "idx_prize_photos_prize")).toEqual([
        "prize_id",
        "sort",
      ]);
      expect(indexColumns(db, "idx_star_redemptions_account")).toEqual([
        "account_id",
        "created_at",
      ]);
      expect(indexColumns(db, "idx_star_redemptions_created")).toEqual([
        "created_at",
      ]);
      expect(indexColumns(db, "idx_star_redemptions_prize")).toEqual([
        "prize_id",
      ]);

      // 默认值：enabled=1、sort=0、时间列自动填充
      db.prepare(
        `INSERT INTO prizes (id, name, star_cost, stock)
         VALUES ('prize-1', '橡皮', 10, 5)`
      ).run();
      const prize = db
        .prepare(
          "SELECT enabled, created_at, updated_at FROM prizes WHERE id = 'prize-1'"
        )
        .get() as {
        enabled: number;
        created_at: string;
        updated_at: string;
      };
      expect(prize.enabled).toBe(1);
      expect(prize.created_at).toMatch(
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
      );
      expect(prize.updated_at).toMatch(
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
      );

      db.prepare(
        `INSERT INTO prize_photos (id, prize_id, path)
         VALUES ('photo-1', 'prize-1', 'shop/prize-1/a.jpg')`
      ).run();
      const photo = db
        .prepare("SELECT sort, created_at FROM prize_photos WHERE id = 'photo-1'")
        .get() as { sort: number; created_at: string };
      expect(photo.sort).toBe(0);
      expect(photo.created_at).toMatch(
        /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
      );
    } finally {
      db.close();
    }
  });

  it("旧库升级不报错：商城表补齐，既有数据与 star_ledger 的 kind CHECK 原样保留", () => {
    const p = path.join(makeDbDir("ra-shop-legacy-"), "readalong.db");
    createV04LegacyDb(p);

    const db = openDb(p);
    try {
      // 既有流水原样保留
      const ledger = db
        .prepare(
          "SELECT account_id, kind, unit_id, stars FROM star_ledger WHERE account_id = 'acc-1'"
        )
        .get();
      expect(ledger).toEqual({
        account_id: "acc-1",
        kind: "baseline",
        unit_id: "u1",
        stars: 5,
      });

      // kind CHECK 未被触碰：兑换 kind 仍然进不了账本
      expect(() =>
        db
          .prepare(
            `INSERT INTO star_ledger
               (account_id, kind, unit_id, run_id, stars, base_stars, doubled, occurred_on, week_start)
             VALUES ('acc-1', 'redeem', 'u1', NULL, -10, -10, 0, '2026-12-01', NULL)`
          )
          .run()
      ).toThrow(/CHECK/);

      // 商城三表与四索引在旧库上补齐
      expect(tableNames(db)).toContain("star_redemptions");
      expect(explicitIndexNames(db, "star_redemptions")).toHaveLength(3);
      expect(explicitIndexNames(db, "prize_photos")).toHaveLength(1);

      // 升级后可正常写商城数据
      db.prepare(
        `INSERT INTO prizes (id, name, star_cost, stock)
         VALUES ('prize-1', '贴纸', 8, 2)`
      ).run();
      const prize = db
        .prepare("SELECT name, stock FROM prizes WHERE id = 'prize-1'")
        .get() as { name: string; stock: number };
      expect(prize).toEqual({ name: "贴纸", stock: 2 });
    } finally {
      db.close();
    }
  });

  it("三个 CHECK 约束拒绝非法值：star_cost<=0、stock<0、stars<=0", () => {
    const p = path.join(makeDbDir("ra-shop-check-"), "readalong.db");
    const db = openDb(p);
    try {
      db.prepare(
        `INSERT INTO accounts (id, email, password_hash)
         VALUES ('acc-1', 'check@test.com', 'x')`
      ).run();

      const insertPrize = db.prepare(
        `INSERT INTO prizes (id, name, star_cost, stock) VALUES (?, ?, ?, ?)`
      );
      expect(() => insertPrize.run("p0", "零星", 0, 1)).toThrow(/CHECK/);
      expect(() => insertPrize.run("p-", "负星", -5, 1)).toThrow(/CHECK/);
      expect(() => insertPrize.run("ps", "负库存", 10, -1)).toThrow(/CHECK/);
      // 合法行可写，证明拦截来自 CHECK 而非语句本身
      insertPrize.run("p1", "橡皮", 10, 5);

      const insertRedemption = db.prepare(
        `INSERT INTO star_redemptions (id, account_id, prize_id, prize_name, stars)
         VALUES (?, 'acc-1', 'p1', '橡皮', ?)`
      );
      expect(() => insertRedemption.run("r0", 0)).toThrow(/CHECK/);
      expect(() => insertRedemption.run("r-", -3)).toThrow(/CHECK/);
      // 合法兑换行可写
      insertRedemption.run("r1", 10);
      const row = db
        .prepare("SELECT stars, prize_name FROM star_redemptions WHERE id = 'r1'")
        .get();
      expect(row).toEqual({ stars: 10, prize_name: "橡皮" });
    } finally {
      db.close();
    }
  });

  it("star_redemptions.prize_id 无外键：开启 foreign_keys 后悬空 prize_id 仍可写，account_id 仍受约束", () => {
    const p = path.join(makeDbDir("ra-shop-nofk-"), "readalong.db");
    const db = openDb(p);
    try {
      // 显式打开外键，证明「prize_id 可悬空」是 schema 设计而非默认不强制
      db.pragma("foreign_keys = ON");
      expect(db.pragma("foreign_keys", { simple: true })).toBe(1);

      db.prepare(
        `INSERT INTO accounts (id, email, password_hash)
         VALUES ('acc-1', 'nofk@test.com', 'x')`
      ).run();

      // prizes 中不存在的 prize_id：设计上必须写入成功（记录自足，靠快照字段）
      db.prepare(
        `INSERT INTO star_redemptions (id, account_id, prize_id, prize_name, stars)
         VALUES ('r-ghost', 'acc-1', 'ghost-prize', '已下架奖品', 12)`
      ).run();
      const ghost = db
        .prepare(
          "SELECT prize_id, prize_name FROM star_redemptions WHERE id = 'r-ghost'"
        )
        .get();
      expect(ghost).toEqual({ prize_id: "ghost-prize", prize_name: "已下架奖品" });

      // account_id 的 REFERENCES 仍然有效：坏账号被外键拦截
      expect(() =>
        db
          .prepare(
            `INSERT INTO star_redemptions (id, account_id, prize_id, prize_name, stars)
             VALUES ('r-bad', 'nobody', 'p1', '橡皮', 10)`
          )
          .run()
      ).toThrow(/FOREIGN KEY/);
    } finally {
      db.close();
    }
  });

  it("重复 openDb 幂等：三表四索引不重复创建、不报错", () => {
    const p = path.join(makeDbDir("ra-shop-idem-"), "readalong.db");
    const first = openDb(p);
    first.close();
    const second = openDb(p);
    try {
      expect(tableNames(second)).toEqual(
        expect.arrayContaining(["prizes", "prize_photos", "star_redemptions"])
      );
      expect(explicitIndexNames(second, "prizes")).toEqual([]);
      expect(explicitIndexNames(second, "prize_photos")).toEqual([
        "idx_prize_photos_prize",
      ]);
      expect(explicitIndexNames(second, "star_redemptions")).toHaveLength(3);
    } finally {
      second.close();
    }
  });
});
