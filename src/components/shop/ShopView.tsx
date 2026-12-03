"use client";

// 星星商城家庭端（V0.5 票 06，原型方案 A）：
// 紫色可用星星横幅 + 奖品卡片网格 + 独立分页 + 兑换状态机 + 兑换记录（每页 5 条）。
// 首屏与翻页都走 HTTP（与壳内其它页一致）：GET /api/shop、/api/shop/redemptions。
// 网格与记录各自持有 page / loading / total，互不串状态。
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/shared/Modal";
import { Confetti } from "./Confetti";
import { Pager } from "./Pager";
import { PrizeCard } from "./PrizeCard";
import { RedeemConfirmDialog } from "./RedeemConfirmDialog";
import { RedemptionTable } from "./RedemptionTable";
import { canAfford, pageCount } from "./shop-utils";
import type {
  Celebration,
  Paged,
  RedeemResponse,
  RedemptionRecord,
  ShopListResponse,
  ShopPrize,
} from "./types";

const PRIZE_PAGE_SIZE = 12;
const REDEMPTION_PAGE_SIZE = 5;

export function ShopView() {
  // 可用星星（GET /api/shop 每次都会带回来）
  const [availableStars, setAvailableStars] = useState<number | null>(null);

  // 奖品网格：独立分页状态
  const [prizes, setPrizes] = useState<ShopPrize[]>([]);
  const [prizeTotal, setPrizeTotal] = useState(0);
  const [prizePageSize, setPrizePageSize] = useState(PRIZE_PAGE_SIZE);
  const [prizePage, setPrizePage] = useState(1);
  const [prizeLoading, setPrizeLoading] = useState(true);
  const [prizeFailed, setPrizeFailed] = useState(false);

  // 兑换记录：独立分页状态
  const [records, setRecords] = useState<RedemptionRecord[]>([]);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [recordsPageSize, setRecordsPageSize] = useState(REDEMPTION_PAGE_SIZE);
  const [recordsPage, setRecordsPage] = useState(1);
  const [recordsLoading, setRecordsLoading] = useState(true);
  const [recordsFailed, setRecordsFailed] = useState(false);

  // 兑换流程状态
  const [confirming, setConfirming] = useState<ShopPrize | null>(null);
  const [insufficient, setInsufficient] = useState<ShopPrize | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [celebration, setCelebration] = useState<Celebration | null>(null);

  // 防连点的同步锁：setState 尚未生效时第二次点击也能被拦住
  const submittingRef = useRef(false);
  const prizeRequest = useRef(0);
  const recordsRequest = useRef(0);

  const loadPrizes = useCallback(async (page: number) => {
    const request = ++prizeRequest.current;
    setPrizeLoading(true);
    setPrizeFailed(false);
    try {
      const res = await fetch(`/api/shop?page=${page}`, { cache: "no-store" });
      if (!res.ok) throw new Error("shop failed");
      const body = (await res.json()) as ShopListResponse;
      if (request !== prizeRequest.current) return;
      setPrizes(body.prizes.items);
      setPrizeTotal(body.prizes.total);
      setPrizePageSize(body.prizes.pageSize);
      setAvailableStars(body.availableStars);
      // 管理端下架让总页数变少时，自动退回最后一页
      const pages = pageCount(body.prizes.total, body.prizes.pageSize);
      if (page > pages) setPrizePage(pages);
    } catch {
      if (request === prizeRequest.current) setPrizeFailed(true);
    } finally {
      if (request === prizeRequest.current) setPrizeLoading(false);
    }
  }, []);

  const loadRecords = useCallback(async (page: number) => {
    const request = ++recordsRequest.current;
    setRecordsLoading(true);
    setRecordsFailed(false);
    try {
      const res = await fetch(`/api/shop/redemptions?page=${page}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("records failed");
      const body = (await res.json()) as Paged<RedemptionRecord>;
      if (request !== recordsRequest.current) return;
      setRecords(body.items);
      setRecordsTotal(body.total);
      setRecordsPageSize(body.pageSize);
      const pages = pageCount(body.total, body.pageSize);
      if (page > pages) setRecordsPage(pages);
    } catch {
      if (request === recordsRequest.current) setRecordsFailed(true);
    } finally {
      if (request === recordsRequest.current) setRecordsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPrizes(prizePage);
  }, [loadPrizes, prizePage]);

  useEffect(() => {
    void loadRecords(recordsPage);
  }, [loadRecords, recordsPage]);

  /** 点「兑换」：余额不足只弹提示、不进确认；充足才打开确认框 */
  function requestRedeem(prize: ShopPrize) {
    if (prize.soldOut || submittingRef.current) return;
    setActionError(null);
    if (availableStars === null || !canAfford(availableStars, prize.starCost)) {
      setInsufficient(prize);
      return;
    }
    setConfirming(prize);
  }

  /** 确认兑换：提交期间按钮禁用；成功撒花 + toast + 就地刷新三块数据 */
  async function confirmRedeem() {
    const prize = confirming;
    if (!prize || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      const res = await fetch("/api/shop/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prizeId: prize.id }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        const code = body?.error?.code;
        setConfirming(null);
        if (code === "insufficient_stars") {
          // 服务端复核兜底：与前端预检同样只提示，不写记录
          setInsufficient(prize);
        } else if (code === "out_of_stock") {
          setActionError("这件奖品刚刚被换完啦，再看看别的吧。");
          void loadPrizes(prizePage);
        } else if (code === "prize_not_found") {
          setActionError("奖品不存在或已下架，已为你刷新列表。");
          void loadPrizes(prizePage);
        } else {
          setActionError("兑换失败，请稍后重试。");
        }
        return;
      }

      const result = (await res.json()) as RedeemResponse;
      setConfirming(null);
      setAvailableStars(result.remainingStars);
      setCelebration({
        id: Date.now(),
        message: `🎉 兑换成功！剩余可用星星 ${result.remainingStars} 颗`,
      });
      // 就地刷新：可用星星/网格（最后一件立即售罄）/记录
      void loadPrizes(prizePage);
      void loadRecords(recordsPage);
    } catch {
      setConfirming(null);
      setActionError("网络开小差了，请重试。");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <h1 className="text-2xl font-bold">星星商城</h1>

      <section className="mt-5 flex flex-col gap-3 rounded-3xl bg-gradient-to-br from-violet-600 to-violet-500 px-6 py-5 text-white shadow-md sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-sm opacity-85">我的可用星星</div>
          <div className="text-[34px] font-extrabold leading-tight">
            {availableStars ?? "…"} ⭐
          </div>
        </div>
        <p className="max-w-xs text-[13px] leading-relaxed opacity-85">
          累计星星口径不变；这里只显示扣除兑换后的净值。
        </p>
      </section>

      {actionError && (
        <p role="alert" className="mt-4 text-base font-semibold text-red-600">
          {actionError}
        </p>
      )}

      <section className="mt-6">
        {prizeFailed ? (
          <div className="rounded-3xl bg-white p-10 text-center text-slate-500 shadow-sm ring-1 ring-slate-100">
            <p role="alert">商城加载失败，请刷新重试</p>
            <button
              type="button"
              onClick={() => void loadPrizes(prizePage)}
              className="mt-3 rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-600"
            >
              重试
            </button>
          </div>
        ) : prizeLoading && prizes.length === 0 ? (
          <div className="rounded-3xl bg-white p-10 text-center text-slate-400 shadow-sm ring-1 ring-slate-100">
            加载中…
          </div>
        ) : prizes.length === 0 ? (
          <div className="rounded-3xl bg-white p-10 text-center text-slate-500 shadow-sm ring-1 ring-slate-100">
            奖品正在准备中，先把星星攒起来吧。
          </div>
        ) : (
          <div className="grid gap-5 [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">
            {prizes.map((prize) => (
              <PrizeCard
                key={prize.id}
                prize={prize}
                availableStars={availableStars ?? 0}
                submitting={submitting}
                onRedeem={requestRedeem}
              />
            ))}
          </div>
        )}

        {!prizeFailed && prizeTotal > 0 && (
          <Pager
            total={prizeTotal}
            pageSize={prizePageSize}
            page={prizePage}
            onChange={setPrizePage}
          />
        )}
      </section>

      <section className="mt-9">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">我的兑换记录</h2>
          {recordsTotal > 0 && (
            <span className="text-sm text-slate-400">
              累计兑换 {recordsTotal} 次
            </span>
          )}
        </div>

        <RedemptionTable
          items={records}
          loading={recordsLoading}
          failed={recordsFailed}
          onRetry={() => void loadRecords(recordsPage)}
        />

        {!recordsFailed && recordsTotal > 0 && (
          <Pager
            total={recordsTotal}
            pageSize={recordsPageSize}
            page={recordsPage}
            onChange={setRecordsPage}
          />
        )}
      </section>

      {confirming && availableStars !== null && (
        <RedeemConfirmDialog
          prize={confirming}
          availableStars={availableStars}
          submitting={submitting}
          onCancel={() => {
            if (!submittingRef.current) setConfirming(null);
          }}
          onConfirm={() => void confirmRedeem()}
        />
      )}

      <Modal
        open={insufficient !== null}
        onClose={() => setInsufficient(null)}
        title="可用星星不足"
        leading={
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-amber-100 text-4xl">
            ⭐
          </div>
        }
        primaryLabel="知道了"
        onPrimary={() => setInsufficient(null)}
      >
        <p className="mt-4 text-lg leading-relaxed text-slate-600">
          可用星星不足，再攒攒。
        </p>
        {insufficient && (
          <p className="mt-2 text-sm text-slate-400">
            「{insufficient.name}」需要 {insufficient.starCost} 颗，你现在有{" "}
            {availableStars ?? 0} 颗。
          </p>
        )}
      </Modal>

      <Confetti celebration={celebration} />
    </div>
  );
}
