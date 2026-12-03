"use client";

// 管理端两页共用的分页器（V0.5 票 07）：样式对齐原型 M1/M2。
// 页码逻辑在 shop-admin.ts（纯函数、有单测）；组件本身不做自动化测试。
import { pageCount, pagerItems } from "./shop-admin";

export function Pager({
  total,
  page,
  pageSize,
  onPage,
}: {
  total: number;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
}) {
  const pages = pageCount(total, pageSize);
  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-1.5">
      <span className="mr-2 text-sm text-slate-500">
        共 {total} 条 · 第 {page}/{pages} 页
      </span>
      <button
        type="button"
        onClick={() => onPage(page - 1)}
        disabled={page <= 1}
        aria-label="上一页"
        className="h-9 min-w-9 rounded-xl border border-slate-200 bg-white px-2 text-base font-bold text-slate-600 disabled:cursor-not-allowed disabled:text-slate-300"
      >
        ‹
      </button>
      {pagerItems(page, pages).map((item, index) =>
        item === "gap" ? (
          <span key={`gap-${index}`} className="px-1 text-sm text-slate-400">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            onClick={() => onPage(item)}
            aria-current={item === page ? "page" : undefined}
            className={`h-9 min-w-9 rounded-xl border px-2 text-sm font-bold ${
              item === page
                ? "border-violet-600 bg-violet-600 text-white"
                : "border-slate-200 bg-white text-slate-600"
            }`}
          >
            {item}
          </button>
        )
      )}
      <button
        type="button"
        onClick={() => onPage(page + 1)}
        disabled={page >= pages}
        aria-label="下一页"
        className="h-9 min-w-9 rounded-xl border border-slate-200 bg-white px-2 text-base font-bold text-slate-600 disabled:cursor-not-allowed disabled:text-slate-300"
      >
        ›
      </button>
    </div>
  );
}
