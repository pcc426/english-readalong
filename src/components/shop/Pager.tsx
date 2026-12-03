"use client";

// 商城通用分页器（V0.5 票 06）：网格与兑换记录各渲染一个实例、各自持有 page，
// 互不共享状态（spec 第一节「独立分页」）。样式对齐原型 .pager。
import { clampPage, pageCount, visiblePages } from "./shop-utils";

export function Pager({
  total,
  pageSize,
  page,
  onChange,
  unitLabel = "条",
}: {
  total: number;
  pageSize: number;
  page: number;
  onChange: (page: number) => void;
  unitLabel?: string;
}) {
  const pages = pageCount(total, pageSize);
  const current = clampPage(page, total, pageSize);

  function go(next: number) {
    if (next < 1 || next > pages || next === current) return;
    onChange(next);
  }

  return (
    <div className="mt-3.5 flex flex-wrap items-center justify-end gap-1.5">
      <span className="mr-2 text-[13px] text-slate-500">
        共 {total} {unitLabel} · 第 {current}/{pages} 页
      </span>
      <button
        type="button"
        onClick={() => go(current - 1)}
        disabled={current <= 1}
        aria-label="上一页"
        className="h-[34px] min-w-[34px] rounded-[10px] border border-slate-200 bg-white px-2 font-bold text-slate-600 disabled:text-slate-300"
      >
        ‹
      </button>
      {visiblePages(current, pages).map((pageNumber) => (
        <button
          key={pageNumber}
          type="button"
          onClick={() => go(pageNumber)}
          aria-current={pageNumber === current ? "page" : undefined}
          className={`h-[34px] min-w-[34px] rounded-[10px] border px-2 font-bold ${
            pageNumber === current
              ? "border-violet-600 bg-violet-600 text-white"
              : "border-slate-200 bg-white text-slate-600"
          }`}
        >
          {pageNumber}
        </button>
      ))}
      <button
        type="button"
        onClick={() => go(current + 1)}
        disabled={current >= pages}
        aria-label="下一页"
        className="h-[34px] min-w-[34px] rounded-[10px] border border-slate-200 bg-white px-2 font-bold text-slate-600 disabled:text-slate-300"
      >
        ›
      </button>
    </div>
  );
}
