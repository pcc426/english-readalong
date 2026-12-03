"use client";

// 管理端·兑换记录（V0.5 票 07）：全量只读，每页 10 条、新到旧，北京时间展示。
// 与奖品管理各自独立分页；不做筛选/导出/撤销（spec 第二节）。
import { useCallback, useEffect, useState } from "react";
import { formatBeijingDateTime } from "@/components/shop/shop-utils";
import { useAdminAccess } from "../../standard/types";
import { AdminGate } from "../AdminGate";
import { Pager } from "../Pager";
import { ShopAdminTabs } from "../ShopAdminTabs";
import {
  ADMIN_REDEMPTIONS_PAGE_SIZE,
  clampPage,
  shopAdminErrorText,
  type AdminRedemptionRow,
  type PaginatedJson,
} from "../shop-admin";

export default function AdminShopRedemptionsPage() {
  const access = useAdminAccess();
  const [data, setData] = useState<PaginatedJson<AdminRedemptionRow> | null>(
    null
  );
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPage = useCallback(async (target: number) => {
    try {
      const res = await fetch(`/api/admin/shop/redemptions?page=${target}`);
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setFailed(true);
        setError(shopAdminErrorText(res.status, body));
        return;
      }
      const result = body as PaginatedJson<AdminRedemptionRow>;
      const clamped = clampPage(target, result.total, result.pageSize);
      if (clamped !== target) {
        setPage(clamped);
        return;
      }
      setFailed(false);
      setError(null);
      setData(result);
    } catch {
      setFailed(true);
      setError("网络开小差了，请刷新重试");
    }
  }, []);

  useEffect(() => {
    if (access !== "allowed") return;
    void fetchPage(page);
  }, [access, page, fetchPage]);

  return (
    <AdminGate access={access}>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <a href="/admin" className="text-lg text-emerald-700">
          ← 返回管理
        </a>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">管理 · 星星商城</h1>
        <p className="mt-1 text-base text-slate-500">
          全量兑换留痕，只读；时间按北京时间展示，从新到旧。
        </p>

        <div className="mt-6">
          <ShopAdminTabs active="redemptions" />
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-2xl bg-red-50 px-4 py-3 text-base text-red-600"
          >
            {error}
          </p>
        )}

        <div className="mt-4 rounded-3xl bg-white p-5 shadow-md ring-1 ring-slate-100">
          {data === null ? (
            failed ? (
              <p className="py-8 text-center text-lg text-slate-400" role="alert">
                加载失败，请刷新重试
              </p>
            ) : (
              <p
                className="py-8 text-center text-lg text-slate-400"
                role="status"
              >
                加载中…
              </p>
            )
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">账号</th>
                      <th className="px-3 py-3">奖品</th>
                      <th className="px-3 py-3">消耗星星</th>
                      <th className="rounded-r-xl px-3 py-3">兑换时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <tr key={row.id} className="border-t border-slate-100">
                        <td className="px-3 py-3 text-slate-700">
                          {row.accountEmail}
                        </td>
                        <td className="px-3 py-3 font-semibold text-slate-800">
                          {row.prizeName}
                        </td>
                        <td className="px-3 py-3 font-bold text-slate-700">
                          {row.stars} ⭐
                        </td>
                        <td className="px-3 py-3 tabular-nums text-slate-600">
                          {formatBeijingDateTime(row.createdAt)}
                        </td>
                      </tr>
                    ))}
                    {data.items.length === 0 && (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-3 py-10 text-center text-base text-slate-400"
                        >
                          还没有兑换记录。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <Pager
                total={data.total}
                page={page}
                pageSize={data.pageSize || ADMIN_REDEMPTIONS_PAGE_SIZE}
                onPage={setPage}
              />
            </>
          )}
        </div>
      </div>
    </AdminGate>
  );
}
