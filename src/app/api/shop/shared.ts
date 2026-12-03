// 商城家庭端路由共享小件（V0.5 票 04）：分页参数解析。
// pageSize 一律由各路由服务端定死（商城 12 / 我的兑换 5），不读前端传值。
import type { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http";

/** 商品网格每页固定 12 条（约 3 行卡片），服务端定死、不信任 query */
export const SHOP_PAGE_SIZE = 12;

/** 我的兑换记录每页固定 5 条（spec：控制纵向占高），服务端定死、不信任 query */
export const REDEMPTIONS_PAGE_SIZE = 5;

/** query `page`：缺省、非整数或 <1 一律按 1 处理（越界页由 LIMIT/OFFSET 自然返回空页） */
export function parsePage(raw: string | null): number {
  if (raw === null) return 1;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/** 请求体 JSON 解析失败的统一 400（形状与其它路由一致） */
export function badRequest(message = "请求格式不对"): NextResponse {
  return errorResponse(400, "BAD_REQUEST", message);
}
