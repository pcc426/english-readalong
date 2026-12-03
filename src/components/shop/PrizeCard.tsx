"use client";

// 奖品卡片（V0.5 票 06，原型方案 A）：
// 照片区 1–3 张原生 scroll-snap 横向滑动 + 圆点指示器（单图不显示指示器）；
// 售罄整图置灰、盖斜置「已售罄」邮戳并禁用按钮；不向孩子展示库存数字。
import { useRef, useState } from "react";
import { canAfford } from "./shop-utils";
import type { ShopPrize } from "./types";

export function PrizeCard({
  prize,
  availableStars,
  submitting,
  onRedeem,
}: {
  prize: ShopPrize;
  availableStars: number;
  /** 兑换提交期间全卡片按钮禁用，防连点 */
  submitting: boolean;
  onRedeem: (prize: ShopPrize) => void;
}) {
  const soldOut = prize.soldOut;
  const affordable = canAfford(availableStars, prize.starCost);

  return (
    <article className="flex flex-col gap-2.5 rounded-3xl bg-white p-3.5 shadow-sm ring-1 ring-slate-100">
      <div className="relative h-[180px] overflow-hidden rounded-2xl bg-slate-100">
        <div className={`h-full ${soldOut ? "opacity-55 grayscale" : ""}`}>
          <PrizePhotos photos={prize.photos} name={prize.name} />
        </div>
        {soldOut && (
          <span className="absolute left-2 top-2.5 z-[2] rotate-[-12deg] rounded-lg border-[3px] border-rose-500 bg-white/85 px-2.5 py-0.5 text-sm font-extrabold tracking-[0.12em] text-rose-500">
            已售罄
          </span>
        )}
      </div>

      <h3 className="text-base font-bold leading-snug">{prize.name}</h3>

      <div className="mt-auto flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-3.5 py-1.5 text-[15px] font-extrabold text-amber-900">
          ⭐ {prize.starCost}
        </span>
        {soldOut ? (
          <button
            type="button"
            disabled
            className="rounded-2xl bg-slate-200 px-4 py-2.5 text-[15px] font-bold text-slate-400"
          >
            已售罄
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onRedeem(prize)}
            disabled={submitting}
            className="rounded-2xl bg-violet-600 px-4 py-2.5 text-[15px] font-bold text-white shadow-sm active:bg-violet-700 disabled:bg-slate-200 disabled:text-slate-400"
          >
            兑换
          </button>
        )}
      </div>

      {!soldOut && !affordable && (
        <p className="text-xs font-bold text-rose-500">可用星星不足</p>
      )}
    </article>
  );
}

/** 照片区：0 张显示占位；1 张直接铺满；多张 scroll-snap 滑动 + 圆点 */
function PrizePhotos({ photos, name }: { photos: string[]; name: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);

  if (photos.length === 0) {
    return (
      <div className="flex h-full items-center justify-center bg-gradient-to-br from-amber-200 to-amber-500 text-5xl">
        🎁
      </div>
    );
  }

  if (photos.length === 1) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- 鉴权媒体路由的动态路径，未配 next/image 域
      <img
        src={photos[0]}
        alt={name}
        className="h-full w-full object-cover"
      />
    );
  }

  function handleScroll() {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    const next = Math.round(track.scrollLeft / track.clientWidth);
    setIndex(Math.min(Math.max(next, 0), photos.length - 1));
  }

  return (
    <div className="relative h-full">
      <div
        ref={trackRef}
        onScroll={handleScroll}
        className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {photos.map((src, photoIndex) => (
          <div
            key={`${src}-${photoIndex}`}
            className="h-full w-full shrink-0 snap-start"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- 同上 */}
            <img
              src={src}
              alt={`${name} 照片 ${photoIndex + 1}`}
              className="h-full w-full object-cover"
            />
          </div>
        ))}
      </div>
      <div
        className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1.5"
        aria-hidden="true"
      >
        {photos.map((_, dotIndex) => (
          <span
            key={dotIndex}
            className={`block h-[7px] rounded-full ${
              dotIndex === index ? "w-[18px] bg-white" : "w-[7px] bg-white/70"
            }`}
          />
        ))}
      </div>
    </div>
  );
}
