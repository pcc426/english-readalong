"use client";

// 管理端·奖品管理（V0.5 票 07）：表格 + 独立分页，新建/编辑弹框，下架/上架/删除二次确认。
// 视觉与交互以 .scratch/v05/prototype-shop.html 的 M1 为准；
// 兑换次数由服务端实时统计（票 05），>0 时前端直接禁用删除（只能下架）。
// UI 不做自动化测试，走手工验收清单。
import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { useAdminAccess } from "../standard/types";
import { AdminGate } from "./AdminGate";
import { Pager } from "./Pager";
import { PrizeDialog } from "./PrizeDialog";
import { ShopAdminTabs } from "./ShopAdminTabs";
import {
  ADMIN_PRIZES_PAGE_SIZE,
  clampPage,
  shopAdminErrorText,
  type AdminPrizeRow,
  type PaginatedJson,
} from "./shop-admin";

type ConfirmAction = {
  kind: "disable" | "enable" | "delete";
  prize: AdminPrizeRow;
};

export default function AdminShopPrizesPage() {
  const access = useAdminAccess();
  const [data, setData] = useState<PaginatedJson<AdminPrizeRow> | null>(null);
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ prize: AdminPrizeRow | null } | null>(
    null
  );
  const [confirming, setConfirming] = useState<ConfirmAction | null>(null);
  const [acting, setActing] = useState(false);

  const fetchPage = useCallback(async (target: number) => {
    try {
      const res = await fetch(`/api/admin/shop/prizes?page=${target}`);
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setFailed(true);
        setError(shopAdminErrorText(res.status, body));
        return;
      }
      const result = body as PaginatedJson<AdminPrizeRow>;
      // 删掉最后一页最后一条后回退到有效页（clampPage 同时兜住越界 page）
      const clamped = clampPage(target, result.total, result.pageSize);
      if (clamped !== target) {
        setPage(clamped);
        return;
      }
      setFailed(false);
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

  async function runConfirm() {
    if (!confirming || acting) return;
    const { kind, prize } = confirming;
    setActing(true);
    setError(null);
    setNotice(null);
    try {
      const res =
        kind === "delete"
          ? await fetch(`/api/admin/shop/prizes/${prize.id}`, {
              method: "DELETE",
            })
          : await fetch(`/api/admin/shop/prizes/${prize.id}`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ enabled: kind === "enable" }),
            });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(shopAdminErrorText(res.status, body));
        setConfirming(null);
        return;
      }
      setNotice(
        kind === "delete"
          ? "奖品已删除（含照片清理）"
          : kind === "enable"
            ? "已重新上架"
            : "已下架"
      );
      setConfirming(null);
      await fetchPage(page);
    } catch {
      setError("网络开小差了，请重试");
      setConfirming(null);
    } finally {
      setActing(false);
    }
  }

  const confirmTone = confirming?.kind === "delete" ? "danger" : "primary";
  const confirmTitle =
    confirming?.kind === "delete"
      ? "确认删除？"
      : confirming?.kind === "enable"
        ? "重新上架？"
        : "确认下架？";

  return (
    <AdminGate access={access}>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <a href="/admin" className="text-lg text-emerald-700">
          ← 返回管理
        </a>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">管理 · 星星商城</h1>
        <p className="mt-1 text-base text-slate-500">
          奖品目录全站共享；下架立即从家庭端商城消失，库存可随时编辑补货。
        </p>

        <div className="mt-6">
          <ShopAdminTabs active="prizes" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-slate-500">
            共 {data?.total ?? 0} 个奖品（含下架）
          </span>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setNotice(null);
              setEditing({ prize: null });
            }}
            className="rounded-2xl bg-violet-600 px-5 py-2.5 text-base font-bold text-white shadow-md active:bg-violet-700"
          >
            ＋ 新建奖品
          </button>
        </div>

        {(error || notice) && (
          <p
            role={error ? "alert" : "status"}
            className={`mt-4 rounded-2xl px-4 py-3 text-base ${
              error ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {error ?? notice}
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
                <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">奖品</th>
                      <th className="px-3 py-3">兑换星数</th>
                      <th className="px-3 py-3">库存</th>
                      <th className="px-3 py-3">兑换次数</th>
                      <th className="px-3 py-3">状态</th>
                      <th className="rounded-r-xl px-3 py-3 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((prize) => (
                      <tr
                        key={prize.id}
                        className="border-t border-slate-100 align-middle"
                      >
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-3">
                            {prize.photos[0] ? (
                              // eslint-disable-next-line @next/next/no-img-element -- 鉴权媒体路由的动态路径
                              <img
                                src={prize.photos[0].url}
                                alt=""
                                className="h-14 w-14 shrink-0 rounded-xl bg-slate-100 object-cover"
                              />
                            ) : (
                              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-xl text-slate-400">
                                🎁
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="truncate font-bold text-slate-800">
                                {prize.name}
                              </div>
                              <div className="text-xs text-slate-500">
                                照片 {prize.photos.length} 张
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 font-semibold text-slate-700">
                          {prize.starCost} ⭐
                        </td>
                        <td className="px-3 py-3 text-slate-700">{prize.stock}</td>
                        <td className="px-3 py-3 font-bold text-slate-700">
                          {prize.redeemCount} 次
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                              prize.enabled
                                ? "bg-emerald-50 text-emerald-600"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {prize.enabled ? "上架中" : "已下架"}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setError(null);
                                setNotice(null);
                                setEditing({ prize });
                              }}
                              className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600 active:bg-slate-200"
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setError(null);
                                setNotice(null);
                                setConfirming({
                                  kind: prize.enabled ? "disable" : "enable",
                                  prize,
                                });
                              }}
                              className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600 active:bg-slate-200"
                            >
                              {prize.enabled ? "下架" : "重新上架"}
                            </button>
                            <span
                              className="inline-flex"
                              title={
                                prize.redeemCount > 0
                                  ? "有兑换记录，只能下架"
                                  : undefined
                              }
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setError(null);
                                  setNotice(null);
                                  setConfirming({ kind: "delete", prize });
                                }}
                                disabled={prize.redeemCount > 0}
                                title={
                                  prize.redeemCount > 0
                                    ? "有兑换记录，只能下架"
                                    : "删除奖品并清理照片"
                                }
                                className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-bold text-red-500 active:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                删除
                              </button>
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {data.items.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-3 py-10 text-center text-base text-slate-400"
                        >
                          还没有奖品，点右上角「新建奖品」开始配置吧。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <Pager
                total={data.total}
                page={page}
                pageSize={data.pageSize || ADMIN_PRIZES_PAGE_SIZE}
                onPage={setPage}
              />
            </>
          )}
        </div>
      </div>

      <PrizeDialog
        open={editing !== null}
        prize={editing?.prize ?? null}
        onClose={() => setEditing(null)}
        onSaved={(message) => {
          setError(null);
          setNotice(message);
          void fetchPage(page);
        }}
      />

      <ConfirmDialog
        open={confirming !== null}
        onClose={() => {
          if (!acting) setConfirming(null);
        }}
        icon={
          confirming?.kind === "delete"
            ? "🗑️"
            : confirming?.kind === "enable"
              ? "🔄"
              : "⏸️"
        }
        title={confirmTitle}
        message={
          confirming?.kind === "delete"
            ? `将永久删除奖品「${confirming.prize.name}」，并清理其 ${
                confirming.prize.photos.length
              } 张照片文件（照片目录一并删除），此操作不可撤销。`
            : confirming?.kind === "enable"
              ? `「${confirming?.prize.name}」将重新出现在家庭端商城。`
              : `「${confirming?.prize.name}」下架后将立即从家庭端商城消失，已有兑换记录保留；之后可随时重新上架。`
        }
        points={
          confirming?.kind === "delete"
            ? ["有兑换记录的奖品不能删除，只能下架"]
            : undefined
        }
        confirmLabel={
          acting
            ? "处理中…"
            : confirming?.kind === "delete"
              ? "确认删除"
              : confirming?.kind === "enable"
                ? "确认上架"
                : "确认下架"
        }
        tone={confirmTone}
        onConfirm={() => void runConfirm()}
      />
    </AdminGate>
  );
}
