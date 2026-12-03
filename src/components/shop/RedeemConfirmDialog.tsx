"use client";

// 兑换确认弹框（V0.5 票 06）：仿照 ConfirmDialog 的 Modal 版式，
// 显示奖品名 / 消耗 / 兑换后剩余；提交期间两个按钮都禁用，防连点重复兑换。
import { Modal } from "@/components/shared/Modal";
import { remainingAfter } from "./shop-utils";
import type { ShopPrize } from "./types";

export function RedeemConfirmDialog({
  prize,
  availableStars,
  submitting,
  onCancel,
  onConfirm,
}: {
  prize: ShopPrize;
  availableStars: number;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const remaining = remainingAfter(availableStars, prize.starCost);

  return (
    <Modal
      open
      onClose={() => {
        if (!submitting) onCancel();
      }}
      title="确认兑换"
      leading={
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-violet-100 text-4xl">
          🎁
        </div>
      }
    >
      <div className="mt-5 flex flex-col gap-2.5 rounded-2xl bg-slate-50 px-4 py-3.5 text-left text-[15px] text-slate-600">
        <div className="flex items-baseline justify-between gap-4">
          <span>奖品</span>
          <b className="text-slate-800">{prize.name}</b>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <span>消耗星星</span>
          <b className="text-slate-800">{prize.starCost} ⭐</b>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <span>兑换后剩余</span>
          <b className="text-emerald-600">{remaining} ⭐</b>
        </div>
      </div>

      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="flex-1 rounded-2xl px-5 py-3 text-base font-semibold text-slate-500 ring-1 ring-slate-200 active:bg-slate-50 disabled:opacity-50"
        >
          再想想
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={submitting}
          className="flex-1 rounded-2xl bg-violet-600 px-5 py-3 text-base font-bold text-white shadow-sm active:bg-violet-700 disabled:bg-slate-200 disabled:text-slate-400"
        >
          {submitting ? "兑换中…" : "确认兑换"}
        </button>
      </div>
    </Modal>
  );
}
