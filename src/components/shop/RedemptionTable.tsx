"use client";

// 「我的兑换记录」表格（V0.5 票 06）：时间 / 奖品 / 消耗三列，只读、新到旧。
// 每页 5 条由接口固定；分页器由外层单独渲染，与奖品网格互不串状态。
import { formatBeijingDateTime } from "./shop-utils";
import type { RedemptionRecord } from "./types";

export function RedemptionTable({
  items,
  loading,
  failed,
  onRetry,
}: {
  items: RedemptionRecord[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  if (failed) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center text-slate-500 shadow-sm ring-1 ring-slate-100">
        <p role="alert">兑换记录加载失败</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-600"
        >
          重试
        </button>
      </div>
    );
  }

  if (loading && items.length === 0) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center text-slate-400 shadow-sm ring-1 ring-slate-100">
        加载中…
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center text-slate-500 shadow-sm ring-1 ring-slate-100">
        还没有兑换记录，去挑一个奖品吧。
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-slate-100">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-4 py-3.5 font-semibold sm:px-[18px]">兑换时间</th>
            <th className="px-4 py-3.5 font-semibold sm:px-[18px]">奖品</th>
            <th className="px-4 py-3.5 font-semibold sm:px-[18px]">消耗星星</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr
              key={item.id}
              className="border-b border-slate-100 last:border-b-0"
            >
              <td className="whitespace-nowrap px-4 py-3.5 text-slate-500 sm:px-[18px]">
                {formatBeijingDateTime(item.createdAt)}
              </td>
              <td className="px-4 py-3.5 font-semibold text-slate-700 sm:px-[18px]">
                {item.prizeName}
              </td>
              <td className="whitespace-nowrap px-4 py-3.5 font-bold text-amber-600 sm:px-[18px]">
                {item.stars} ⭐
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
