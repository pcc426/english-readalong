// 管理端商城两页的纯逻辑小件（V0.5 票 07）：只走 HTTP 的类型、错误码翻译、分页计算。
// 壳内页面不引 src/lib 的服务端类型（沿用 admin/standard 的约定），这里按接口响应手写形状。
// 不写组件单测；本文件的纯函数有 shop-admin.test.ts 覆盖。

/** 奖品照片（管理接口带 id，删图/排序要用） */
export interface AdminPrizePhoto {
  id: string;
  url: string;
}

/** GET /api/admin/shop/prizes 的行 */
export interface AdminPrizeRow {
  id: string;
  name: string;
  starCost: number;
  stock: number;
  enabled: boolean;
  redeemCount: number;
  photos: AdminPrizePhoto[];
  createdAt: string;
  updatedAt: string;
}

/** 管理端全量兑换记录行（join 账号 email） */
export interface AdminRedemptionRow {
  id: string;
  accountId: string;
  prizeId: string;
  prizeName: string;
  stars: number;
  createdAt: string;
  accountEmail: string;
}

export interface PaginatedJson<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** 管理接口固定页大小：奖品列表 5（票 05 服务端定死，前端只用于分页器展示兜底） */
export const ADMIN_PRIZES_PAGE_SIZE = 5;
/** 管理端兑换记录固定页大小 10 */
export const ADMIN_REDEMPTIONS_PAGE_SIZE = 10;

/**
 * 服务端错误码 → 中文提示（票 07 要求 409 等业务码不能裸给用户）。
 * 优先查固定映射；没有映射时退回服务端 message；再退回状态码兜底。
 */
const ERROR_TEXT: Record<string, string> = {
  has_redemptions: "有兑换记录，只能下架",
  last_photo: "至少保留一张照片",
  photo_limit: "每个奖品最多 3 张照片",
  INVALID_ORDER: "照片顺序不正确，请刷新后重试",
  prize_not_found: "奖品不存在，可能已被删除",
  photo_not_found: "照片不存在，可能已被删除",
  TOO_LARGE: "单张图片不能超过 2MB",
  UNSUPPORTED_FORMAT: "仅支持 JPG / PNG / WebP 图片",
  FORBIDDEN: "仅管理员可执行此操作",
  BAD_REQUEST: "请求格式不对，请检查后重试",
  UNAUTHORIZED: "登录已过期，请重新登录",
};

interface ErrorBody {
  error?: { code?: unknown; message?: unknown };
}

export function shopAdminErrorText(status: number, body: unknown): string {
  const error = (body as ErrorBody | null)?.error;
  const code = typeof error?.code === "string" ? error.code : null;
  if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
  if (typeof error?.message === "string" && error.message.trim() !== "") {
    return error.message;
  }
  return `请求失败（${status}），请重试`;
}

/** 总页数：至少 1 页（空列表也显示 1/1） */
export function pageCount(total: number, pageSize: number): number {
  if (
    !Number.isFinite(total) ||
    !Number.isFinite(pageSize) ||
    total <= 0 ||
    pageSize <= 0
  ) {
    return 1;
  }
  return Math.max(1, Math.ceil(total / pageSize));
}

/** 把页码夹到 [1, pages]；非法值按 1 处理。删掉最后一页最后一条后用它回退。 */
export function clampPage(page: number, total: number, pageSize: number): number {
  const pages = pageCount(total, pageSize);
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(Math.floor(page), pages);
}

/** 分页器页码项：页数多时只显示首尾与当前页附近，其余用 "gap" 省略 */
export type PagerItem = number | "gap";

export function pagerItems(current: number, totalPages: number): PagerItem[] {
  const pages = Math.max(1, Math.floor(totalPages) || 1);
  const active = Math.min(Math.max(1, Math.floor(current) || 1), pages);
  if (pages <= 7) {
    return Array.from({ length: pages }, (_, index) => index + 1);
  }
  const wanted = new Set<number>([1, pages]);
  for (let n = active - 1; n <= active + 1; n += 1) {
    if (n >= 1 && n <= pages) wanted.add(n);
  }
  const sorted = Array.from(wanted).sort((a, b) => a - b);
  const items: PagerItem[] = [];
  let previous = 0;
  for (const n of sorted) {
    if (previous !== 0 && n - previous > 1) items.push("gap");
    items.push(n);
    previous = n;
  }
  return items;
}
