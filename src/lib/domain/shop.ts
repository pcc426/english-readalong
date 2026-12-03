// 星星商城领域逻辑（V0.5 票 02）：纯数据访问与业务规则，不碰 Next 请求/响应。
// 口径以 .scratch/v05/spec.md 第三、四节为准：
// - 可用星星 = SUM(star_ledger.stars) − SUM(star_redemptions.stars)，只读派生，不落余额列；
// - 兑换只写 star_redemptions（快照 prize_name/stars），绝不写 star_ledger；
// - 扣库存走条件 UPDATE + changes 断言，整个兑换包在一个 better-sqlite3 事务里。
import { randomUUID } from "node:crypto";
import type { Db } from "../db";

/** 领域错误码：路由层负责映射成 { error: { code, message } }，字符串不可改（票 02 锁定） */
export type ShopErrorCode =
  | "insufficient_stars"
  | "out_of_stock"
  | "prize_not_found"
  | "has_redemptions"
  | "last_photo";

export class ShopError extends Error {
  constructor(
    readonly code: ShopErrorCode,
    message: string
  ) {
    super(message);
    this.name = "ShopError";
  }
}

/** 分页 pageSize 领域层封顶：路由层固定默认值（家庭 5 / 管理 10），但不信任前端任意值 */
export const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 10;
/** 每奖品照片上限（spec 第四节：1–3 张） */
export const MAX_PRIZE_PHOTOS = 3;

export interface PageOptions {
  page?: number;
  pageSize?: number;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PrizePhoto {
  id: string;
  path: string;
  sort: number;
}

export interface Prize {
  id: string;
  name: string;
  starCost: number;
  stock: number;
  enabled: boolean;
  photos: PrizePhoto[];
  createdAt: string;
  updatedAt: string;
}

/** 家庭端卡片：售罄（stock=0）仍返回，由 soldOut 驱动置灰与禁用；下架奖品不进这个列表 */
export interface ShopPrize extends Prize {
  soldOut: boolean;
}

/** 管理端行：含下架奖品与实时兑换次数 */
export interface AdminPrize extends Prize {
  redeemCount: number;
}

export interface Redemption {
  id: string;
  accountId: string;
  prizeId: string;
  /** 兑换时快照：奖品改名/调价不影响历史记录 */
  prizeName: string;
  stars: number;
  createdAt: string;
}

export interface AdminRedemption extends Redemption {
  accountEmail: string;
}

export interface RedeemResult {
  starsSpent: number;
  remainingStars: number;
  redemption: Redemption;
}

interface PrizeRow {
  id: string;
  name: string;
  star_cost: number;
  stock: number;
  enabled: number;
  created_at: string;
  updated_at: string;
}

interface PhotoRow {
  id: string;
  prize_id: string;
  path: string;
  sort: number;
}

interface RedemptionRow {
  id: string;
  account_id: string;
  prize_id: string;
  prize_name: string;
  stars: number;
  created_at: string;
}

// page<1 或非整数按 1 处理（票 02：page 越界不报错，由 LIMIT/OFFSET 自然返回空页）
function normalizePage(page: unknown): number {
  return typeof page === "number" && Number.isInteger(page) && page >= 1
    ? page
    : 1;
}

function normalizePageSize(pageSize: unknown): number {
  if (
    typeof pageSize !== "number" ||
    !Number.isInteger(pageSize) ||
    pageSize < 1
  ) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(pageSize, MAX_PAGE_SIZE);
}

function toPrize(row: PrizeRow, photos: PrizePhoto[]): Prize {
  return {
    id: row.id,
    name: row.name,
    starCost: row.star_cost,
    stock: row.stock,
    enabled: row.enabled === 1,
    photos,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRedemption(row: RedemptionRow): Redemption {
  return {
    id: row.id,
    accountId: row.account_id,
    prizeId: row.prize_id,
    prizeName: row.prize_name,
    stars: row.stars,
    createdAt: row.created_at,
  };
}

/** 一批奖品的照片一次查回按 sort 分组，避免列表 N+1；同 sort 内按插入序兜底 */
function photosByPrize(db: Db, prizeIds: readonly string[]): Map<string, PrizePhoto[]> {
  const map = new Map<string, PrizePhoto[]>();
  if (prizeIds.length === 0) return map;
  const placeholders = prizeIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT id, prize_id, path, sort FROM prize_photos
       WHERE prize_id IN (${placeholders})
       ORDER BY prize_id, sort, rowid`
    )
    .all(...prizeIds) as PhotoRow[];
  for (const row of rows) {
    const list = map.get(row.prize_id) ?? [];
    list.push({ id: row.id, path: row.path, sort: row.sort });
    map.set(row.prize_id, list);
  }
  return map;
}

/** 一批奖品的兑换次数（管理列表 redeemCount 与删除前 has_redemptions 同口径） */
function redeemCountsByPrize(
  db: Db,
  prizeIds: readonly string[]
): Map<string, number> {
  const map = new Map<string, number>();
  if (prizeIds.length === 0) return map;
  const placeholders = prizeIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT prize_id, COUNT(*) AS n FROM star_redemptions
       WHERE prize_id IN (${placeholders}) GROUP BY prize_id`
    )
    .all(...prizeIds) as Array<{ prize_id: string; n: number }>;
  for (const row of rows) map.set(row.prize_id, row.n);
  return map;
}

/**
 * 可用星星：账本累计 − 兑换消耗，每次读取现算（spec 第三节）。
 * 无账本/无兑换时 COALESCE 兜底为 0，绝不允许出现负值口径之外的 NaN/null。
 */
export function availableStars(db: Db, accountId: string): number {
  const row = db
    .prepare(
      `SELECT
         (SELECT COALESCE(SUM(stars), 0) FROM star_ledger
          WHERE account_id = ?)
         -
         (SELECT COALESCE(SUM(stars), 0) FROM star_redemptions
          WHERE account_id = ?) AS available`
    )
    .get(accountId, accountId) as { available: number };
  return row.available;
}

/** 家庭端商城：仅上架奖品，售罄照常返回；新奖品在前 */
export function listShopPrizes(
  db: Db,
  options: PageOptions = {}
): Paginated<ShopPrize> {
  const page = normalizePage(options.page);
  const pageSize = normalizePageSize(options.pageSize);
  const total = (
    db
      .prepare("SELECT COUNT(*) AS n FROM prizes WHERE enabled = 1")
      .get() as { n: number }
  ).n;
  const rows = db
    .prepare(
      `SELECT * FROM prizes WHERE enabled = 1
       ORDER BY created_at DESC, rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(pageSize, (page - 1) * pageSize) as PrizeRow[];
  const photos = photosByPrize(
    db,
    rows.map((r) => r.id)
  );
  const items = rows.map((row) => ({
    ...toPrize(row, photos.get(row.id) ?? []),
    soldOut: row.stock === 0,
  }));
  return { items, total, page, pageSize };
}

/** 管理端奖品列表：含下架，每行带实时 redeemCount */
export function listAdminPrizes(
  db: Db,
  options: PageOptions = {}
): Paginated<AdminPrize> {
  const page = normalizePage(options.page);
  const pageSize = normalizePageSize(options.pageSize);
  const total = (
    db.prepare("SELECT COUNT(*) AS n FROM prizes").get() as { n: number }
  ).n;
  const rows = db
    .prepare(
      `SELECT * FROM prizes
       ORDER BY created_at DESC, rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(pageSize, (page - 1) * pageSize) as PrizeRow[];
  const photos = photosByPrize(
    db,
    rows.map((r) => r.id)
  );
  const counts = redeemCountsByPrize(
    db,
    rows.map((r) => r.id)
  );
  const items = rows.map((row) => ({
    ...toPrize(row, photos.get(row.id) ?? []),
    redeemCount: counts.get(row.id) ?? 0,
  }));
  return { items, total, page, pageSize };
}

/** 本账号兑换记录：新到旧分页（路由层固定 pageSize=5） */
export function listMyRedemptions(
  db: Db,
  accountId: string,
  options: PageOptions = {}
): Paginated<Redemption> {
  const page = normalizePage(options.page);
  const pageSize = normalizePageSize(options.pageSize);
  const total = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM star_redemptions WHERE account_id = ?"
      )
      .get(accountId) as { n: number }
  ).n;
  const rows = db
    .prepare(
      `SELECT * FROM star_redemptions WHERE account_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(accountId, pageSize, (page - 1) * pageSize) as RedemptionRow[];
  return { items: rows.map(toRedemption), total, page, pageSize };
}

/** 全量兑换记录（管理端）：join accounts 带 email，新到旧（路由层固定 pageSize=10） */
export function listAllRedemptions(
  db: Db,
  options: PageOptions = {}
): Paginated<AdminRedemption> {
  const page = normalizePage(options.page);
  const pageSize = normalizePageSize(options.pageSize);
  const total = (
    db.prepare("SELECT COUNT(*) AS n FROM star_redemptions").get() as {
      n: number;
    }
  ).n;
  const rows = db
    .prepare(
      `SELECT r.id, r.account_id, r.prize_id, r.prize_name, r.stars,
              r.created_at, a.email AS account_email
       FROM star_redemptions r
       JOIN accounts a ON a.id = r.account_id
       ORDER BY r.created_at DESC, r.rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(pageSize, (page - 1) * pageSize) as Array<
    RedemptionRow & { account_email: string }
  >;
  const items = rows.map((row) => ({
    ...toRedemption(row),
    accountEmail: row.account_email,
  }));
  return { items, total, page, pageSize };
}

function getPrizeRow(db: Db, prizeId: string): PrizeRow | undefined {
  return db
    .prepare("SELECT * FROM prizes WHERE id = ?")
    .get(prizeId) as PrizeRow | undefined;
}

/**
 * 兑换事务（spec 第四节五步）：
 * 事务内重算可用星星（不信任预检）→ 奖品存在且上架 → 星星足够 →
 * 条件 UPDATE 扣库存并断言 changes===1（并发/售罄的唯一权威口径）→ 写快照流水。
 * 任一步失败整体回滚；不写 star_ledger，账本只增口径与成长曲线不受影响。
 */
export function redeem(
  db: Db,
  accountId: string,
  prizeId: string
): RedeemResult {
  const tx = db.transaction((): RedeemResult => {
    const prize = getPrizeRow(db, prizeId);
    // 不存在与下架同一错误码：不向前端暴露奖品是否存在
    if (!prize || prize.enabled !== 1) {
      throw new ShopError("prize_not_found", "奖品不存在或已下架");
    }
    const available = availableStars(db, accountId);
    if (available < prize.star_cost) {
      throw new ShopError("insufficient_stars", "可用星星不足，再攒攒");
    }
    // 条件扣库存：stock>0 与 enabled=1 写进 WHERE，并发兑换时只有一个事务能拿到 changes=1
    const decrement = db
      .prepare(
        `UPDATE prizes
         SET stock = stock - 1, updated_at = datetime('now')
         WHERE id = ? AND stock > 0 AND enabled = 1`
      )
      .run(prizeId);
    if (decrement.changes !== 1) {
      throw new ShopError("out_of_stock", "奖品已售罄");
    }
    const id = randomUUID();
    db.prepare(
      `INSERT INTO star_redemptions
         (id, account_id, prize_id, prize_name, stars)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, accountId, prizeId, prize.name, prize.star_cost);
    const inserted = db
      .prepare("SELECT * FROM star_redemptions WHERE id = ?")
      .get(id) as RedemptionRow;
    return {
      starsSpent: prize.star_cost,
      remainingStars: availableStars(db, accountId),
      redemption: toRedemption(inserted),
    };
  });
  return tx();
}

export interface CreatePrizeInput {
  name: string;
  starCost: number;
  stock: number;
  enabled?: boolean;
}

/** 输入类错误没有对应的商城错误码（五个 code 只覆盖票 02 的业务冲突），用普通 Error，路由层映射 400 */
function assertPrizeInput(input: {
  name?: unknown;
  starCost?: unknown;
  stock?: unknown;
}): void {
  if (input.name !== undefined) {
    if (typeof input.name !== "string" || input.name.trim() === "") {
      throw new Error("奖品名称不能为空");
    }
  }
  if (
    input.starCost !== undefined &&
    (!Number.isInteger(input.starCost) || (input.starCost as number) < 1)
  ) {
    throw new Error("兑换星数必须是正整数");
  }
  if (
    input.stock !== undefined &&
    (!Number.isInteger(input.stock) || (input.stock as number) < 0)
  ) {
    throw new Error("库存必须是不小于 0 的整数");
  }
}

export function createPrize(db: Db, input: CreatePrizeInput): Prize {
  assertPrizeInput(input);
  const id = randomUUID();
  db.prepare(
    `INSERT INTO prizes (id, name, star_cost, stock, enabled)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    id,
    input.name.trim(),
    input.starCost,
    input.stock,
    input.enabled === false ? 0 : 1
  );
  return toPrize(getPrizeRow(db, id)!, []);
}

export interface UpdatePrizeInput {
  name?: string;
  starCost?: number;
  stock?: number;
  enabled?: boolean;
}

/** 局部更新名称/星数/库存/上架状态，始终刷新 updated_at；奖品缺失抛 prize_not_found */
export function updatePrize(
  db: Db,
  prizeId: string,
  input: UpdatePrizeInput
): Prize {
  if (!getPrizeRow(db, prizeId)) {
    throw new ShopError("prize_not_found", "奖品不存在或已下架");
  }
  assertPrizeInput(input);
  const sets: string[] = [];
  const params: unknown[] = [];
  if (input.name !== undefined) {
    sets.push("name = ?");
    params.push(input.name.trim());
  }
  if (input.starCost !== undefined) {
    sets.push("star_cost = ?");
    params.push(input.starCost);
  }
  if (input.stock !== undefined) {
    sets.push("stock = ?");
    params.push(input.stock);
  }
  if (input.enabled !== undefined) {
    sets.push("enabled = ?");
    params.push(input.enabled ? 1 : 0);
  }
  const tx = db.transaction(() => {
    if (sets.length > 0) {
      db.prepare(
        `UPDATE prizes SET ${sets.join(", ")}, updated_at = datetime('now')
         WHERE id = ?`
      ).run(...params, prizeId);
    }
  });
  tx();
  const row = getPrizeRow(db, prizeId)!;
  return toPrize(row, photosByPrize(db, [prizeId]).get(prizeId) ?? []);
}

/** 上架/下架开关：下架立即从家庭端商城消失，库存与兑换记录原样保留 */
export function setEnabled(db: Db, prizeId: string, enabled: boolean): void {
  const info = db
    .prepare(
      `UPDATE prizes SET enabled = ?, updated_at = datetime('now') WHERE id = ?`
    )
    .run(enabled ? 1 : 0, prizeId);
  if (info.changes !== 1) {
    throw new ShopError("prize_not_found", "奖品不存在或已下架");
  }
}

/**
 * 删奖品：有兑换记录 → has_redemptions（记录自足保留，只能下架）；
 * 无记录 → 事务内删照片行与奖品行，返回照片路径清单，由调用方清理磁盘文件。
 */
export function deletePrize(db: Db, prizeId: string): string[] {
  if (!getPrizeRow(db, prizeId)) {
    throw new ShopError("prize_not_found", "奖品不存在或已下架");
  }
  const count = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM star_redemptions WHERE prize_id = ?"
      )
      .get(prizeId) as { n: number }
  ).n;
  if (count > 0) {
    throw new ShopError("has_redemptions", "该奖品已有兑换记录，不能删除");
  }
  const tx = db.transaction((): string[] => {
    const photos = db
      .prepare("SELECT path FROM prize_photos WHERE prize_id = ?")
      .all(prizeId) as Array<{ path: string }>;
    db.prepare("DELETE FROM prize_photos WHERE prize_id = ?").run(prizeId);
    db.prepare("DELETE FROM prizes WHERE id = ?").run(prizeId);
    return photos.map((p) => p.path);
  });
  return tx();
}

/** 追加照片到最后（sort 接当前最大值 +1）；超过 3 张拒绝，路径为相对 uploads 根 */
export function addPhoto(
  db: Db,
  prizeId: string,
  path: string
): PrizePhoto {
  if (!getPrizeRow(db, prizeId)) {
    throw new ShopError("prize_not_found", "奖品不存在或已下架");
  }
  if (typeof path !== "string" || path.trim() === "") {
    throw new Error("照片路径不能为空");
  }
  const count = (
    db
      .prepare("SELECT COUNT(*) AS n FROM prize_photos WHERE prize_id = ?")
      .get(prizeId) as { n: number }
  ).n;
  if (count >= MAX_PRIZE_PHOTOS) {
    throw new Error(`每个奖品最多 ${MAX_PRIZE_PHOTOS} 张照片`);
  }
  const id = randomUUID();
  const nextSort = (
    db
      .prepare(
        "SELECT COALESCE(MAX(sort) + 1, 0) AS next FROM prize_photos WHERE prize_id = ?"
      )
      .get(prizeId) as { next: number }
  ).next;
  db.prepare(
    "INSERT INTO prize_photos (id, prize_id, path, sort) VALUES (?, ?, ?, ?)"
  ).run(id, prizeId, path.trim(), nextSort);
  const row = db
    .prepare("SELECT id, prize_id, path, sort FROM prize_photos WHERE id = ?")
    .get(id) as PhotoRow;
  return { id: row.id, path: row.path, sort: row.sort };
}

/** 删单张照片：剩最后 1 张时拒绝（last_photo），保证奖品始终有首图 */
export function deletePhoto(db: Db, photoId: string): void {
  const photo = db
    .prepare("SELECT id, prize_id FROM prize_photos WHERE id = ?")
    .get(photoId) as { id: string; prize_id: string } | undefined;
  if (!photo) {
    throw new Error("照片不存在");
  }
  const count = (
    db
      .prepare("SELECT COUNT(*) AS n FROM prize_photos WHERE prize_id = ?")
      .get(photo.prize_id) as { n: number }
  ).n;
  if (count <= 1) {
    throw new ShopError("last_photo", "至少保留一张奖品照片");
  }
  db.prepare("DELETE FROM prize_photos WHERE id = ?").run(photoId);
}

/**
 * 重排照片：ids 第一个即首图（sort 最小）。
 * 必须且只能包含该奖品现有的全部照片，缺漏/混入/重复一律拒绝，避免静默丢图。
 */
export function reorderPhotos(
  db: Db,
  prizeId: string,
  ids: readonly string[]
): void {
  if (!getPrizeRow(db, prizeId)) {
    throw new ShopError("prize_not_found", "奖品不存在或已下架");
  }
  const existing = db
    .prepare("SELECT id FROM prize_photos WHERE prize_id = ?")
    .all(prizeId) as Array<{ id: string }>;
  const existingIds = new Set(existing.map((r) => r.id));
  const given = new Set(ids);
  if (
    ids.length === 0 ||
    ids.length !== existingIds.size ||
    given.size !== ids.length ||
    ids.some((id) => !existingIds.has(id))
  ) {
    throw new Error("照片顺序必须包含该奖品的全部照片且不能重复");
  }
  const update = db.prepare(
    "UPDATE prize_photos SET sort = ? WHERE id = ? AND prize_id = ?"
  );
  const tx = db.transaction(() => {
    ids.forEach((id, index) => update.run(index, id, prizeId));
  });
  tx();
}
