// 商城前端纯工具（V0.5 票 06）：分页计算、撒花降级判断、时间展示。
// 组件本身不做单测（项目约定），这些可独立验证的判断集中在这里。

import { parseDbUtc } from "@/lib/domain/beijing-date";

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 总页数：至少 1 页；非法输入按 1 页处理（与接口 page 缺省语义一致） */
export function pageCount(total: number, pageSize: number): number {
  if (
    !Number.isFinite(total) ||
    total <= 0 ||
    !Number.isFinite(pageSize) ||
    pageSize <= 0
  ) {
    return 1;
  }
  return Math.max(1, Math.ceil(total / pageSize));
}

/** 把页码夹到 [1, 总页数]，非整数/越界都收敛到合法页 */
export function clampPage(
  page: number,
  total: number,
  pageSize: number
): number {
  const pages = pageCount(total, pageSize);
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(Math.floor(page), pages);
}

/** 分页器上显示的页码窗口：总页数不超过 max 时全显示，否则以当前页居中 */
export function visiblePages(
  current: number,
  totalPages: number,
  max = 5
): number[] {
  const pages = Math.max(1, Math.floor(totalPages) || 1);
  const size = Math.max(1, Math.floor(max) || 1);
  const at = Math.min(Math.max(Math.floor(current) || 1, 1), pages);
  if (pages <= size) {
    return Array.from({ length: pages }, (_, index) => index + 1);
  }
  const start = Math.min(
    Math.max(at - Math.floor(size / 2), 1),
    pages - size + 1
  );
  return Array.from({ length: size }, (_, index) => start + index);
}

/** 可用星星是否够兑换 */
export function canAfford(availableStars: number, starCost: number): boolean {
  return availableStars >= starCost;
}

/** 兑换后剩余（不足时不出现负数，仅用于展示兜底） */
export function remainingAfter(
  availableStars: number,
  starCost: number
): number {
  return Math.max(0, availableStars - starCost);
}

/** 读取 prefers-reduced-motion 的 matches；null/undefined 视为未开启 */
export function isReducedMotion(
  query: { matches: boolean } | null | undefined
): boolean {
  return query?.matches === true;
}

/** 是否播放撒花动画：开启「减少动态效果」时只留 toast（spec 第六节） */
export function shouldCelebrateAnimated(
  prefersReducedMotion: boolean
): boolean {
  return !prefersReducedMotion;
}

/** SQLite UTC 时间串 → 北京时间 "YYYY-MM-DD HH:mm"；无法解析时原样返回 */
export function formatBeijingDateTime(value: string): string {
  const utc = parseDbUtc(value);
  if (Number.isNaN(utc.getTime())) return value;
  const beijing = new Date(utc.getTime() + BEIJING_OFFSET_MS)
    .toISOString()
    .replace("T", " ");
  return beijing.slice(0, 16);
}
